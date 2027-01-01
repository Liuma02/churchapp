import type { EngineCommand, OutputFrame } from '@studio/shared';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ProgramStage } from './components/stage/ProgramStage';
import { Follower } from './engine/follower';
import { Mixer } from './engine/mixer';
import type { RecorderEvent, RecorderStart } from './engine/recorder.worker';
import { i420ToNv12 } from './engine/nv12';
import { keep } from './media/keep';
import { onPort } from './media/ports';
import './styles/output.css';

const CAMERA = { width: 1280, height: 720 };
const mixer = new Mixer();
const follower = new Follower((e) => event(e));
let recorder: Worker | null = null;
let captured: MediaStream | null = null;
let cameraTrack: MediaStreamTrack | null = null;
let cameraPort: MessagePort | null = null;
let cameraStarted = 0;
const { event } = window.studioEngine;
const text = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** This page capturing its own picture: exactly what the output shows. */
async function picture(width: number, height: number): Promise<MediaStreamTrack> {
  if (!captured?.getVideoTracks().some((t) => t.readyState === 'live')) {
    captured = await navigator.mediaDevices.getDisplayMedia({ video: { width, height, frameRate: 30 }, audio: false, preferCurrentTab: true } as DisplayMediaStreamOptions);
  }
  return captured.getVideoTracks()[0]!.clone();
}
function releasePicture(): void {
  if (recorder || cameraTrack) return;
  captured?.getTracks().forEach((t) => t.stop());
  captured = null;
}

async function record(width: number, height: number): Promise<void> {
  const tracks: MediaStreamTrack[] = [];
  let ended = false;
  const finish = (result: { type: 'recorded'; durationMs: number } | { type: 'record-failed'; message: string }): void => {
    if (ended) return;
    ended = true;
    recorder?.terminate();
    recorder = null;
    tracks.forEach((t) => t.stop());
    releasePicture();
    event(result);
  };
  try {
    const video = await picture(width, height);
    const audio = mixer.track.clone();
    tracks.push(video, audio);
    const worker = new Worker(new URL('./engine/recorder.worker.ts', import.meta.url), { type: 'module' });
    recorder = worker;
    worker.onmessage = ({ data }: MessageEvent<RecorderEvent>) => {
      switch (data.type) {
        case 'started': event({ type: 'recording' }); break;
        case 'data': window.studioEngine.chunk(data.data); break;
        case 'done': finish({ type: 'recorded', durationMs: data.durationMs }); break;
        case 'failed': finish({ type: 'record-failed', message: data.message });
      }
    };
    worker.onerror = (e) => finish({ type: 'record-failed', message: e.message || 'The recording stopped unexpectedly.' });
    const start: RecorderStart = { video: new MediaStreamTrackProcessor({ track: video as MediaStreamVideoTrack, maxBufferSize: 4 }).readable, audio: new MediaStreamTrackProcessor({ track: audio as MediaStreamAudioTrack, maxBufferSize: 200 }).readable, width, height };
    worker.postMessage(start, [start.video, start.audio] as unknown as Transferable[]);
  } catch (error) { finish({ type: 'record-failed', message: text(error) }); }
}

async function startCamera(): Promise<void> {
  const run = ++cameraStarted;
  try {
    const track = await picture(CAMERA.width, CAMERA.height);
    if (run !== cameraStarted) { track.stop(); return; }
    await track.applyConstraints({ width: CAMERA.width, height: CAMERA.height, frameRate: 30 });
    cameraTrack = track;
    const reader = new MediaStreamTrackProcessor({ track: track as MediaStreamVideoTrack, maxBufferSize: 1 }).readable.getReader();
    const scaler = new OffscreenCanvas(CAMERA.width, CAMERA.height).getContext('2d', { alpha: false })!;
    let buffer = new Uint8Array(0);
    while (run === cameraStarted) {
      const { value, done } = await reader.read();
      if (done) break;
      let frame = value;
      // 1080p recording captures at 1080p, and the virtual camera is always 720p.
      if (frame.displayWidth !== CAMERA.width || frame.displayHeight !== CAMERA.height || frame.format !== 'I420') {
        scaler.drawImage(frame, 0, 0, CAMERA.width, CAMERA.height);
        const timestamp = frame.timestamp;
        frame.close();
        frame = new VideoFrame(scaler.canvas, { timestamp });
      }
      const nv12 = frame.format === 'I420' ? await planar(frame) : rgbToNv12(scaler.getImageData(0, 0, CAMERA.width, CAMERA.height).data);
      frame.close();
      // Copied, not transferred: a transferred buffer does not survive the step to another kind of process.
      cameraPort?.postMessage(nv12.buffer);
    }
    async function planar(frame: VideoFrame): Promise<Uint8Array<ArrayBuffer>> {
      const size = frame.allocationSize();
      if (buffer.length < size) buffer = new Uint8Array(size);
      return i420ToNv12(buffer, await frame.copyTo(buffer), CAMERA.width, CAMERA.height);
    }
  } catch (error) { if (run === cameraStarted) event({ type: 'camera-failed', message: text(error) }); }
}
function rgbToNv12(rgba: Uint8ClampedArray): Uint8Array<ArrayBuffer> {
  const { width, height } = CAMERA;
  const out = new Uint8Array((width * height * 3) / 2);
  for (let i = 0, p = 0; i < width * height; i += 1, p += 4) out[i] = 16 + 0.1826 * rgba[p]! + 0.6142 * rgba[p + 1]! + 0.062 * rgba[p + 2]!;
  let at = width * height;
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) {
    const p = (y * width + x) * 4;
    const [r, g, b] = [rgba[p]!, rgba[p + 1]!, rgba[p + 2]!];
    out[at++] = 128 - 0.1006 * r - 0.3386 * g + 0.4392 * b;
    out[at++] = 128 + 0.4392 * r - 0.3989 * g - 0.0403 * b;
  }
  return out;
}
function stopCamera(): void {
  cameraStarted += 1;
  cameraTrack?.stop();
  cameraTrack = null;
  cameraPort?.close();
  cameraPort = null;
  releasePicture();
}
onPort('virtual-camera', (port) => { cameraPort?.close(); cameraPort = port; });

/** Capture sends a picture only when something changes. One pixel that flickers between two near-blacks keeps still scenes flowing. */
function Heartbeat() {
  const [on, setOn] = useState(false);
  useEffect(() => { const timer = setInterval(() => setOn((x) => !x), 50); return () => clearInterval(timer); }, []);
  return <div style={{ position: 'fixed', right: 0, bottom: 0, width: 1, height: 1, background: on ? '#000000' : '#020202' }} />;
}

function Engine() {
  const [frame, setFrame] = useState<OutputFrame | null>(null);
  const [active, setActive] = useState(false);
  useEffect(() => {
    window.studioEngine.onCommand((command: EngineCommand) => {
      switch (command.type) {
        case 'frame': setFrame((now) => keep(now, command.frame)); mixer.setFrame(command.frame); break;
        case 'audio': mixer.configure(command.channels, command.masterGainDb, command.soundDelayMs, command.monitorDeviceId); break;
        case 'follow': follower.set(command.order, command.prepare); break;
        case 'video': setActive(command.active); break;
        case 'record': void record(command.width, command.height); break;
        case 'record-stop': recorder?.postMessage('stop'); break;
        case 'camera-start': void startCamera(); break;
        case 'camera-stop': stopCamera();
      }
    });
    const timer = setInterval(() => event({ type: 'levels', levels: mixer.levels() }), 66);
    void document.fonts.ready.then(() => window.studioEngine.ready());
    return () => clearInterval(timer);
  }, []);
  // With only sound to do, drawing the picture would be wasted work.
  return active && frame ? <><ProgramStage frame={frame} /><Heartbeat /></> : null;
}
createRoot(document.getElementById('root')!).render(<Engine />);
