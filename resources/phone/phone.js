// @ts-check
// The camera page a phone opens from the pairing code. Plain JavaScript, so it is served exactly as written.
'use strict';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const viaCable = ['localhost', '127.0.0.1'].includes(location.hostname);
const platform = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? 'iphone' : /Android/.test(navigator.userAgent) ? 'android' : 'other';
const STORE = 'production-studio-camera';
const BACKOFF = [500, 1000, 2000, 4000, 5000];
const MESSAGE_LIMIT = 300;

/** @type {{phoneId?: number, secret?: string, computer?: string, name?: string, size?: string, rate?: number, cameraId?: string, facing?: string, mic?: boolean}} */
let saved = {};
try { saved = JSON.parse(localStorage.getItem(STORE) ?? '{}'); } catch { /* storage can be off in private browsing */ }
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(saved)); } catch { /* pairing then lasts until the page closes */ } };

let token = new URLSearchParams(location.hash.slice(1)).get('t');
// The code works once, so it is removed from the address and from the history.
if (token) history.replaceState(null, '', location.pathname);

/** @type {MediaStream | null} */ let stream = null;
/** @type {{id: string, label: string, facing: 'front' | 'back' | 'other'}[]} */ let cameras = [];
/** @type {{close: () => void, send: (message: object) => void, sendSound: (packet: ArrayBuffer) => void, replaceTrack: (track: MediaStreamTrack) => void, describe: () => Promise<Record<string, string>>} | null} */ let link = null;
let running = false;
let attempt = 0;
let retryTimer = 0;
let generation = 0;
/** @type {number | null} */ let encodeMs = null;
/** @type {string | null} */ let problem = null;

const setStatus = (/** @type {string} */ text, /** @type {'off' | 'waiting' | 'live'} */ state) => { $('status').textContent = text; $('light').dataset.state = state; };
const say = (/** @type {string} */ text, error = false) => { $('message').textContent = text; $('message').dataset.tone = error ? 'error' : ''; };
const showSetup = (/** @type {boolean} */ setup) => { document.body.dataset.view = setup ? 'setup' : 'live'; if (setup) $('sheet').close(); };
/** Something the person filming should know while the camera runs. */
const note = (/** @type {string | null} */ text) => { $('note').textContent = text ?? ''; $('note').hidden = !text; };

class Refused extends Error {}
async function post(/** @type {string} */ path, /** @type {object} */ body, /** @type {Record<string, string>} */ headers = {}) {
  const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const reply = await response.json().catch(() => ({}));
  if (response.status === 401 || response.status === 403) throw new Refused(reply.error ?? 'Refused');
  if (!response.ok) throw new Error(reply.error ?? `The computer answered ${response.status}`);
  return reply;
}

async function pair() {
  if (!token) throw new Refused('Scan the code shown on the computer to pair this phone.');
  const reply = await post('/api/pair', { token, name: saved.name, platform });
  token = null;
  saved = { ...saved, phoneId: reply.phoneId, secret: reply.secret, computer: reply.computer };
  save();
}
const credentials = () => `Bearer ${saved.phoneId}.${saved.secret}`;

const facingOf = (/** @type {string} */ label) => /** @type {'front' | 'back' | 'other'} */ (/front|user|selfie|face ?time/i.test(label) ? 'front' : /back|rear|environment/i.test(label) ? 'back' : 'other');

/** Changes to the camera run one after another; two at once would leave one camera open and unseen. */
let sentShape = '';
let cameraWork = Promise.resolve();
function openCamera() {
  const next = cameraWork.then(startCamera);
  cameraWork = next.catch(() => undefined);
  return next;
}
async function startCamera() {
  const [width, height] = (saved.size ?? '1280x720').split('x').map(Number);
  /** @type {MediaTrackConstraints} */
  const wanted = { width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: saved.rate ?? 30 } };
  const choice = saved.cameraId ? { deviceId: { exact: saved.cameraId } } : { facingMode: { ideal: saved.facing ?? 'environment' } };
  // Many phones cannot open two cameras at once, so the old one is released first.
  stream?.getTracks().forEach((t) => t.stop());
  let next;
  try { next = await navigator.mediaDevices.getUserMedia({ video: { ...wanted, ...choice }, audio: false }); } catch (error) {
    if (!saved.cameraId || /** @type {Error} */ (error).name === 'NotAllowedError') throw error;
    delete saved.cameraId;
    next = await navigator.mediaDevices.getUserMedia({ video: { ...wanted, facingMode: { ideal: 'environment' } }, audio: false });
  }
  stream = next;
  const track = next.getVideoTracks()[0];
  if ('contentHint' in track) track.contentHint = 'motion';
  track.addEventListener('ended', () => { if (stream === next && running) void restartCamera(); });
  $('preview').srcObject = next;
  const settings = track.getSettings();
  saved.cameraId = settings.deviceId;
  cameras = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}`, facing: facingOf(d.label) }));
  const front = settings.facingMode === 'user' || cameras.find((c) => c.id === settings.deviceId)?.facing === 'front';
  $('preview').style.transform = front ? 'scaleX(-1)' : ''; // like a mirror, on this screen only
  $('camera').replaceChildren(...cameras.map((c) => new Option(c.label, c.id, false, c.id === settings.deviceId)));
  $('size').value = saved.size ?? '1280x720';
  $('rate').value = String(saved.rate ?? 30);
  problem = null;
  save();
  // Some phone encoders stop when the picture size changes, so a new size gets a new connection.
  const shape = `${settings.width}x${settings.height}`;
  if (link && !viaCable && shape !== sentShape) void connect(); else link?.replaceTrack(track);
  sentShape = shape;
  sendInfo();
}
/** @type {AudioContext | null} */ let sound = null;
/** @type {{stream: MediaStream, node: AudioWorkletNode, source: MediaStreamAudioSourceNode} | null} */ let mic = null;
let micState = /** @type {'on' | 'off' | 'blocked'} */ ('off');
let micReady = false;
/** Begins anywhere, so that a page opened again is never taken for the one before. */
let micStream = Math.floor(Math.random() * 256);
let soundMs = 10;
let micWork = Promise.resolve();
/** Must be called from a tap the first time: phones start sound only then. */
function wakeSound() {
  sound ??= new AudioContext({ latencyHint: 'interactive' });
  if (sound.state !== 'running') void sound.resume();
}
function setMic(/** @type {'on' | 'off' | 'blocked'} */ state) {
  micState = state;
  $('mic').setAttribute('aria-pressed', String(state === 'on'));
  $('mic').toggleAttribute('data-blocked', state === 'blocked');
  $('mic').querySelector('use').setAttribute('href', state === 'on' ? '#i-mic' : '#i-mic-off');
  $('mic-text').textContent = { on: 'Mic on', off: 'Mic off', blocked: 'No mic' }[state];
  if (state !== 'on') $('level').style.transform = '';
  sendInfo();
}
function closeMic() {
  if (!mic) return;
  mic.node.port.onmessage = null;
  mic.source.disconnect();
  mic.node.disconnect();
  mic.stream.getTracks().forEach((t) => t.stop());
  mic = null;
}
/** Opens or closes the microphone to match what was chosen. Changes run one after another. */
function updateMic() {
  micWork = micWork.then(async () => {
    closeMic();
    if (!running || saved.mic === false) { void sound?.suspend(); setMic('off'); return; }
    try {
      wakeSound();
      const context = /** @type {AudioContext} */ (sound);
      if (!micReady) { await context.audioWorklet.addModule('/mic.js'); micReady = true; }
      micStream = (micStream + 1) % 256;
      // Processing meant for calls would spoil music, and would pump the level of a preacher across the room.
      const next = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 }, video: false });
      if (!running || /** @type {boolean | undefined} */ (saved.mic) === false) { next.getTracks().forEach((t) => t.stop()); setMic('off'); return; }
      const track = next.getAudioTracks()[0];
      const latency = /** @type {{latency?: number}} */ (track.getSettings()).latency ?? 0.01;
      soundMs = Math.min(100, Math.round(10 + latency * 1000));
      const source = context.createMediaStreamSource(next);
      const node = new AudioWorkletNode(context, 'microphone', { numberOfOutputs: 1, processorOptions: { stream: micStream } });
      node.port.onmessage = ({ data }) => { link?.sendSound(data.packet); showLevel(data.peak); };
      // Joined to the speaker only so that it runs. Its output is silence.
      source.connect(node).connect(context.destination);
      mic = { stream: next, node, source };
      track.addEventListener('ended', () => { if (mic?.stream === next && running) updateMic(); });
      setMic('on');
      note(null);
    } catch (error) {
      const denied = /** @type {any} */ (error)?.name === 'NotAllowedError';
      setMic('blocked');
      note(denied ? 'Picture only: the browser was not allowed to use the microphone. Allow it in the page settings, then tap No mic.' : 'Picture only: the microphone could not be opened. Close other apps that use it, then tap No mic.');
    }
  });
}
let shownPeak = 0;
let shownAt = 0;
function showLevel(/** @type {number} */ peak) {
  shownPeak = Math.max(shownPeak, peak);
  if (performance.now() - shownAt < 80) return;
  shownAt = performance.now();
  const db = shownPeak > 0.001 ? 20 * Math.log10(shownPeak) : -60;
  $('level').style.transform = `scaleY(${Math.max(0, Math.min(1, (db + 60) / 60)).toFixed(2)})`;
  shownPeak = 0;
}

async function restartCamera() {
  try { await openCamera(); } catch (error) { problem = cameraProblem(error); setStatus(problem, 'waiting'); sendInfo(); }
}
function cameraProblem(/** @type {any} */ error) {
  if (error?.name === 'NotAllowedError') return platform === 'iphone' ? 'Safari was not allowed to use the camera. Tap the page settings in the address bar, choose Website Settings, and allow the camera.' : 'The browser was not allowed to use the camera. Tap the lock in the address bar and allow the camera.';
  if (error?.name === 'NotReadableError') return 'Another app is using the camera. Close it and try again.';
  if (error?.name === 'NotFoundError') return 'No camera was found.';
  return String(error?.message ?? error).slice(0, MESSAGE_LIMIT);
}

function info() {
  const settings = stream?.getVideoTracks()[0]?.getSettings() ?? {};
  return { type: 'info', name: saved.name, platform, app: 'browser', cameras: cameras.slice(0, 20), cameraId: settings.deviceId ?? null, width: settings.width ?? 0, height: settings.height ?? 0, frameRate: settings.frameRate ?? 0, encodeMs, soundMs, sound: micState, problem };
}
function sendInfo() { link?.send(info()); }

/** Requests from the computer. */
async function onControl(/** @type {any} */ message) {
  if (message.type === 'ping') link?.send({ type: 'pong', t: message.t, clock: Date.now() });
  else if (message.type === 'forgotten') { forget('This phone was removed on the computer. Scan a new code to use it again.'); }
  else if (message.type === 'configure') {
    const size = message.width ? `${message.width}x${message.height}` : saved.size;
    const rate = message.frameRate ?? saved.rate;
    const cameraId = message.cameraId ?? saved.cameraId;
    if (size === saved.size && rate === saved.rate && cameraId === saved.cameraId) return;
    Object.assign(saved, { size, rate, cameraId });
    await restartCamera();
  }
}

/** Over Wi-Fi: a direct WebRTC connection. Only addresses on the local network are offered. */
async function connectWireless(/** @type {() => void} */ onDown) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const channel = pc.createDataChannel('control');
  // Sound that arrives late is of no use, so it is sent again only for a moment.
  const voice = pc.createDataChannel('sound', { ordered: false, maxPacketLifeTime: 150 });
  let down = false;
  const fail = () => { if (!down) { down = true; clearInterval(timer); pc.close(); onDown(); } };
  channel.onmessage = ({ data }) => void onControl(JSON.parse(data));
  channel.onclose = fail;
  const track = /** @type {MediaStream} */ (stream).getVideoTracks()[0];
  const transceiver = pc.addTransceiver(track, { direction: 'sendonly' });
  const codecs = RTCRtpSender.getCapabilities?.('video')?.codecs ?? [];
  const h264 = codecs.filter((c) => c.mimeType === 'video/H264');
  if (h264.length && transceiver.setCodecPreferences) transceiver.setCodecPreferences([...h264, ...codecs.filter((c) => c.mimeType !== 'video/H264' && !/H265|AV1/i.test(c.mimeType))]);
  let graceful = 0;
  pc.onconnectionstatechange = () => {
    clearTimeout(graceful);
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') fail();
    // A short gap, such as moving between access points, often mends itself.
    if (pc.connectionState === 'disconnected') graceful = window.setTimeout(fail, 2500);
  };
  const limitBitrate = async () => {
    const parameters = transceiver.sender.getParameters();
    if (!parameters.encodings?.length) return;
    parameters.encodings[0].maxBitrate = { '640x480': 1_800_000, '1280x720': 4_500_000, '1920x1080': 9_000_000 }[saved.size ?? '1280x720'] ?? 4_500_000;
    await transceiver.sender.setParameters(parameters).catch(() => undefined);
  };
  let encoded = 0;
  let stalled = 0;
  const timer = setInterval(async () => {
    const stats = [...(await pc.getStats()).values()].find((s) => s.type === 'outbound-rtp');
    // A connection that looks fine but sends nothing is started again.
    const sending = document.visibilityState === 'visible' && stream?.getVideoTracks().some((t) => t.readyState === 'live' && !t.muted);
    stalled = pc.connectionState === 'connected' && sending && (stats?.framesEncoded ?? 0) === encoded ? stalled + 1 : 0;
    encoded = stats?.framesEncoded ?? 0;
    if (stalled >= 2) { fail(); return; }
    if (stats?.framesEncoded) encodeMs = Math.round((stats.totalEncodeTime / stats.framesEncoded) * 1000);
    sendInfo();
  }, 2000);
  try {
    await pc.setLocalDescription();
    await new Promise((resolve) => { if (pc.iceGatheringState === 'complete') resolve(null); else { setTimeout(resolve, 2000); pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') resolve(null); }; } });
    const reply = await post('/api/connect', { sdp: pc.localDescription?.sdp, info: info() }, { authorization: credentials() });
    await pc.setRemoteDescription({ type: 'answer', sdp: reply.sdp });
    await limitBitrate();
    await new Promise((resolve, reject) => {
      const limit = setTimeout(() => reject(new Error('The computer was found, but video could not get through. Check that both are on the same Wi-Fi network and that it allows devices to see each other.')), 10000);
      const check = () => { if (pc.connectionState === 'connected') { clearTimeout(limit); resolve(null); } else if (pc.connectionState === 'failed') { clearTimeout(limit); reject(new Error('Video could not get through to the computer.')); } };
      pc.addEventListener('connectionstatechange', check);
      check();
    });
  } catch (error) { down = true; clearInterval(timer); pc.close(); throw error; }
  return {
    close: () => { down = true; clearInterval(timer); pc.close(); },
    sendSound: (/** @type {ArrayBuffer} */ packet) => { if (voice.readyState === 'open' && voice.bufferedAmount < 60_000) voice.send(packet); },
    send: (/** @type {object} */ message) => { if (channel.readyState === 'open') channel.send(JSON.stringify(message)); },
    replaceTrack: (/** @type {MediaStreamTrack} */ next) => { void transceiver.sender.replaceTrack(next).then(limitBitrate); },
    describe: async () => {
      const all = [...(await pc.getStats()).values()];
      const out = all.find((s) => s.type === 'outbound-rtp');
      const path = all.find((s) => s.type === 'candidate-pair' && s.nominated);
      const codec = all.find((s) => s.id === out?.codecId);
      return { Connection: 'Wi-Fi (WebRTC)', Codec: codec?.mimeType?.slice(6) ?? '', 'Sent picture': out?.frameWidth ? `${out.frameWidth} × ${out.frameHeight}, ${Math.round(out.framesPerSecond ?? 0)} per second` : '', 'Round trip': path?.currentRoundTripTime !== undefined ? `${Math.round(path.currentRoundTripTime * 1000)} ms` : '', Encoding: encodeMs === null ? '' : `${encodeMs} ms` };
    },
  };
}

/** Over a cable: H.264 through the port that adb carries to the computer. WebRTC cannot travel that way. */
async function connectCable(/** @type {() => void} */ onDown) {
  if (typeof VideoEncoder === 'undefined' || !('MediaStreamTrackProcessor' in window)) throw new Error('This browser cannot send video over USB. Use Chrome, or the Production Studio Camera app.');
  const socket = new WebSocket(`ws://${location.host}/usb`);
  socket.binaryType = 'arraybuffer';
  await new Promise((resolve, reject) => {
    const limit = setTimeout(() => reject(new Error('The computer did not answer over the cable.')), 6000);
    socket.onopen = () => socket.send(JSON.stringify({ auth: credentials() }));
    socket.onmessage = () => { clearTimeout(limit); resolve(null); };
    socket.onclose = (event) => { clearTimeout(limit); reject(event.code === 4003 ? new Refused('This phone is no longer paired.') : new Error('The cable connection closed.')); };
  });
  let run = 0;
  let wantKey = true;
  let frames = 0;
  const encode = async (/** @type {MediaStreamTrack} */ track) => {
    const mine = ++run;
    // @ts-expect-error -- Chromium only, checked above
    const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
    /** @type {VideoEncoder | null} */ let encoder = null;
    let shape = '';
    for (;;) {
      const { value: frame, done } = await reader.read();
      if (done || mine !== run) { frame?.close(); break; }
      const [width, height] = [frame.displayWidth & ~1, frame.displayHeight & ~1];
      if (!encoder || encoder.state === 'closed' || shape !== `${width}x${height}`) {
        if (encoder && encoder.state !== 'closed') encoder.close();
        shape = `${width}x${height}`;
        encoder = new VideoEncoder({
          output: (chunk) => {
            const packet = new Uint8Array(9 + chunk.byteLength);
            packet[0] = chunk.type === 'key' ? 1 : 0;
            new DataView(packet.buffer).setBigUint64(1, BigInt(Math.round(chunk.timestamp)));
            chunk.copyTo(packet.subarray(9));
            const took = Date.now() - chunk.timestamp / 1000;
            encodeMs = Math.round(encodeMs === null ? took : encodeMs * 0.95 + took * 0.05);
            if (socket.readyState === WebSocket.OPEN) socket.send(packet);
            frames += 1;
          },
          error: () => { wantKey = true; },
        });
        const big = Math.max(width, height) > 1280;
        encoder.configure({ codec: big ? 'avc1.42E028' : 'avc1.42E01F', width, height, bitrate: big ? 10_000_000 : 6_000_000, framerate: saved.rate ?? 30, latencyMode: 'realtime', avc: { format: 'annexb' } });
        wantKey = true;
      }
      // When the cable cannot keep up, pictures are skipped rather than delayed.
      if (encoder.encodeQueueSize > 2 || socket.bufferedAmount > 1_000_000) { frame.close(); continue; }
      const stamped = new VideoFrame(frame, { timestamp: Date.now() * 1000 });
      frame.close();
      encoder.encode(stamped, { keyFrame: wantKey || frames % 120 === 0 });
      wantKey = false;
      stamped.close();
    }
    if (encoder && encoder.state !== 'closed') encoder.close();
  };
  const send = (/** @type {object} */ message) => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); };
  const timer = setInterval(sendInfo, 2000);
  let down = false;
  const finish = () => { run += 1; clearInterval(timer); };
  socket.onmessage = ({ data }) => { const message = JSON.parse(data); if (message.type === 'keyframe') wantKey = true; else void onControl(message); };
  socket.onclose = (event) => { finish(); if (event.code === 4003) forget('This phone was removed on the computer. Scan a new code to use it again.'); else if (event.code === 4000) stop('This phone is connected from another tab.'); else if (!down) { down = true; onDown(); } };
  send(info());
  void encode(/** @type {MediaStream} */ (stream).getVideoTracks()[0]);
  return {
    close: () => { down = true; finish(); socket.close(); },
    send,
    sendSound: (/** @type {ArrayBuffer} */ packet) => { if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 1_000_000) socket.send(packet); },
    replaceTrack: (/** @type {MediaStreamTrack} */ track) => void encode(track),
    describe: async () => ({ Connection: 'USB cable', Codec: 'H264', 'Pictures sent': String(frames), Encoding: encodeMs === null ? '' : `${encodeMs} ms` }),
  };
}

let liveSince = 0;
function reconnect(/** @type {string} */ why) {
  link = null;
  if (!running) return;
  const delay = BACKOFF[Math.min(attempt, BACKOFF.length - 1)];
  attempt += 1;
  setStatus(`${why} Trying again.`, 'waiting');
  clearTimeout(retryTimer);
  retryTimer = window.setTimeout(() => void connect(), delay);
}
async function connect() {
  const mine = ++generation;
  clearTimeout(retryTimer);
  link?.close();
  link = null;
  setStatus(attempt ? 'Reconnecting' : 'Connecting', 'waiting');
  try {
    if (!saved.secret) await pair();
    if (!stream?.getVideoTracks().some((t) => t.readyState === 'live')) await openCamera();
    const next = await (viaCable ? connectCable : connectWireless)(() => reconnect('The connection was lost.'));
    if (mine !== generation || !running) { next.close(); return; }
    if (!mic && micState !== 'blocked') updateMic(); // asked for after the camera, so that each question is clear
    link = next;
    attempt = 0;
    liveSince ||= Date.now();
    setStatus(`Live to ${saved.computer ?? 'the computer'}`, 'live');
    sendInfo();
  } catch (error) {
    if (mine !== generation || !running) return;
    if (error instanceof Refused) {
      // A fresh code replaces an old pairing without asking.
      if (token && saved.secret) { delete saved.secret; void connect(); return; }
      forget(error.message);
    } else if (/** @type {Error} */ (error).name === 'NotAllowedError') stop(cameraProblem(error), true);
    else reconnect(error instanceof TypeError ? 'The computer cannot be reached.' : `${/** @type {Error} */ (error).message}`);
  }
}

function stop(message = 'Stopped.', error = false) {
  running = false;
  generation += 1;
  clearTimeout(retryTimer);
  link?.close();
  link = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  $('preview').srcObject = null;
  liveSince = 0;
  $('clock').textContent = '';
  note(null);
  updateMic();
  void wakeLock?.release();
  setStatus('Not connected', 'off');
  say(message, error);
  showSetup(true);
}
function forget(/** @type {string} */ message) {
  delete saved.secret;
  delete saved.phoneId;
  save();
  stop(message, true);
}

/** @type {any} */ let wakeLock = null;
const stayAwake = async () => { try { wakeLock = await /** @type {any} */ (navigator).wakeLock?.request('screen'); } catch { /* the phone then follows its own screen timeout */ } };

$('name').value = saved.name ?? (platform === 'iphone' ? 'iPhone' : /** @type {any} */ (/Android [^;]*; ([^;)]+)/.exec(navigator.userAgent))?.[1]?.replace(/ Build.*/, '').replace(/^K$/, 'Android phone') ?? 'Phone');
$('start').addEventListener('click', () => {
  saved.name = $('name').value.trim() || 'Phone';
  save();
  running = true;
  attempt = 0;
  showSetup(false);
  wakeSound();
  void stayAwake();
  void connect();
});
$('stop').addEventListener('click', () => stop());
$('mic').addEventListener('click', () => { if (micState !== 'blocked') saved.mic = saved.mic === false; save(); wakeSound(); updateMic(); });
$('more').addEventListener('click', () => $('sheet').showModal());
$('close').addEventListener('click', () => $('sheet').close());
$('sheet').addEventListener('click', (/** @type {MouseEvent} */ event) => { if (event.target === $('sheet')) $('sheet').close(); });
$('flip').addEventListener('click', () => {
  const current = cameras.find((c) => c.id === saved.cameraId);
  const other = cameras.find((c) => c.facing === (current?.facing === 'front' ? 'back' : 'front')) ?? cameras[(cameras.findIndex((c) => c.id === saved.cameraId) + 1) % cameras.length];
  if (other) { saved.cameraId = other.id; void restartCamera(); }
});
$('camera').addEventListener('change', () => { saved.cameraId = $('camera').value; void restartCamera(); });
$('size').addEventListener('change', () => { saved.size = $('size').value; void restartCamera(); });
$('rate').addEventListener('change', () => { saved.rate = Number($('rate').value); void restartCamera(); });
document.addEventListener('visibilitychange', () => {
  // Phones stop the camera while the page is hidden. Everything is brought back when it returns.
  if (document.visibilityState !== 'visible' || !running) return;
  void stayAwake();
  if (saved.mic !== false && micState !== 'blocked' && (sound?.state !== 'running' || !mic?.stream.getAudioTracks().some((t) => t.readyState === 'live' && !t.muted))) updateMic();
  if (!stream?.getVideoTracks().some((t) => t.readyState === 'live' && !t.muted)) void restartCamera();
  if (!link) { attempt = 0; void connect(); }
});
window.addEventListener('online', () => { if (running && !link) { attempt = 0; void connect(); } });
setInterval(async () => {
  if (liveSince) { const s = Math.floor((Date.now() - liveSince) / 1000); $('clock').textContent = `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${String(Math.floor(s / 60) % 60).padStart(s >= 3600 ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`; }
  if (!link || !$('sheet').open) return;
  const settings = stream?.getVideoTracks()[0]?.getSettings() ?? {};
  const rows = { Computer: saved.computer ?? '', ...(await link.describe()), Camera: `${settings.width ?? 0} × ${settings.height ?? 0}, ${Math.round(settings.frameRate ?? 0)} per second`, Microphone: micState === 'on' ? `On, ${sound?.sampleRate} Hz` : micState === 'off' ? 'Off' : 'Not available' };
  $('details').replaceChildren(...Object.entries(rows).filter(([, v]) => v).flatMap(([k, v]) => { const [dt, dd] = [document.createElement('dt'), document.createElement('dd')]; dt.textContent = k; dd.textContent = v; return [dt, dd]; }));
}, 1000);

if (!window.isSecureContext || !navigator.mediaDevices) { say('This page has to be opened from the code on the computer, over https, to use the camera.', true); $('start').disabled = true; }
else if (!token && !saved.secret) { say('Scan the code shown on the computer to pair this phone.'); $('start').disabled = true; }
else if (saved.secret && !token) say(`Paired with ${saved.computer}.`);
setStatus('Not connected', 'off');
