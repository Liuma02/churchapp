import { AppendOnlyStreamTarget, EncodedAudioPacketSource, EncodedPacket, EncodedVideoPacketSource, Mp4OutputFormat, Output } from 'mediabunny';
import { Quickest } from '../media/timeline';

/**
 * Records the programme to MP4. The browser's own recorder begins its two tracks at times that differ by up to
 * a fifth of a second. Here the sound is the clock: it is stored without gaps, and every picture is placed at the sample
 * that was playing when the picture was taken, for as long as the recording lasts.
 */
export interface RecorderStart { video: ReadableStream<VideoFrame>; audio: ReadableStream<AudioData>; width: number; height: number }
export type RecorderEvent = { type: 'started' } | { type: 'data'; data: ArrayBuffer } | { type: 'done'; durationMs: number } | { type: 'failed'; message: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<RecorderStart | 'stop'>) => void) | null; postMessage(message: RecorderEvent, transfer?: Transferable[]): void };
/** Both clocks are watched for this long before anything is stored. */
const SETTLE_MS = 1000;
const KEY_EVERY_S = 2;
const VIDEO_CODECS = ['avc1.640028', 'avc1.4D0028', 'avc1.42E028'];

let stopping = false;
let begun = false;
scope.onmessage = ({ data }) => {
  if (data === 'stop') { stopping = true; return; }
  if (begun) return;
  begun = true;
  record(data).catch((error: unknown) => scope.postMessage({ type: 'failed', message: error instanceof Error ? error.message : String(error) }));
};

async function record({ video, audio, width, height }: RecorderStart): Promise<void> {
  const sounds = audio.getReader();
  const pictures = video.getReader();
  const firstSound = await sounds.read();
  if (!firstSound.value) throw new Error('There is no sound to record.');
  const { sampleRate, numberOfChannels } = firstSound.value;
  firstSound.value.close();

  let failure: Error | null = null;
  const fail = (error: Error): void => { failure ??= error; stopping = true; };
  const videoConfig = { width, height, bitrate: height > 720 ? 9_000_000 : 5_000_000, framerate: 30, latencyMode: 'realtime' as const };
  let codec: string | undefined;
  for (const c of VIDEO_CODECS) if ((await VideoEncoder.isConfigSupported({ ...videoConfig, codec: c })).supported) { codec = c; break; }
  if (!codec) throw new Error('This computer cannot make MP4 recordings.');
  const soundConfig = { sampleRate, numberOfChannels, bitrate: 160_000 };
  const aac = (await AudioEncoder.isConfigSupported({ ...soundConfig, codec: 'mp4a.40.2' })).supported;

  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 1 }),
    target: new AppendOnlyStreamTarget(new WritableStream({ write(bytes) { const data = bytes.slice().buffer; scope.postMessage({ type: 'data', data }, [data]); } })),
  });
  const videoTrack = new EncodedVideoPacketSource('avc');
  const soundTrack = new EncodedAudioPacketSource(aac ? 'aac' : 'opus');
  output.addVideoTrack(videoTrack);
  output.addAudioTrack(soundTrack);
  await output.start();

  const videoEncoder = new VideoEncoder({ output: (chunk, meta) => { videoTrack.add(EncodedPacket.fromEncodedChunk(chunk), meta).catch(fail); }, error: fail });
  videoEncoder.configure({ ...videoConfig, codec });
  const soundEncoder = new AudioEncoder({ output: (chunk, meta) => { soundTrack.add(EncodedPacket.fromEncodedChunk(chunk), meta).catch(fail); }, error: fail });
  soundEncoder.configure({ ...soundConfig, codec: aac ? 'mp4a.40.2' : 'opus' });

  const soundClock = new Quickest();
  const pictureClock = new Quickest();
  const began = performance.now();
  let heard = 0;
  /** The first sample that is stored. Null until the clocks have settled. */
  let origin: number | null = null;
  let last = -1;
  let nextKey = 0;

  const listen = async (): Promise<void> => {
    while (!stopping) {
      const { value: data, done } = await sounds.read();
      if (done) return;
      const now = performance.now();
      soundClock.add(now, now - ((heard + data.numberOfFrames) / sampleRate) * 1000);
      if (origin === null && now - began > SETTLE_MS) { origin = heard; scope.postMessage({ type: 'started' }); }
      if (origin !== null) {
        const samples = new Float32Array(data.numberOfFrames * numberOfChannels);
        for (let c = 0; c < numberOfChannels; c += 1) data.copyTo(samples.subarray(c * data.numberOfFrames, (c + 1) * data.numberOfFrames), { planeIndex: c, format: 'f32-planar' });
        const placed = new AudioData({ format: 'f32-planar', sampleRate, numberOfChannels, numberOfFrames: data.numberOfFrames, timestamp: Math.round(((heard - origin) / sampleRate) * 1e6), data: samples });
        soundEncoder.encode(placed);
        placed.close();
      }
      heard += data.numberOfFrames;
      data.close();
    }
  };
  const watch = async (): Promise<void> => {
    while (!stopping) {
      const { value: frame, done } = await pictures.read();
      if (done) return;
      const now = performance.now();
      const taken = frame.timestamp / 1000 + pictureClock.add(now, now - frame.timestamp / 1000);
      if (origin !== null && videoEncoder.encodeQueueSize < 8) {
        const at = last < 0 ? 0 : Math.round((taken - soundClock.value - (origin / sampleRate) * 1000) * 1000);
        if (at > last) {
          const placed = new VideoFrame(frame, { timestamp: at });
          const keyFrame = at >= nextKey;
          if (keyFrame) nextKey = at + KEY_EVERY_S * 1e6;
          videoEncoder.encode(placed, { keyFrame });
          placed.close();
          last = at;
        }
      }
      frame.close();
    }
  };
  // Waiting for a picture must not keep a recording from ending.
  await Promise.race([Promise.all([listen(), watch()]), new Promise<void>((resolve) => { const check = (): void => { if (stopping) setTimeout(resolve, 100); else setTimeout(check, 50); }; check(); })]);
  stopping = true;
  await Promise.all([videoEncoder, soundEncoder].map((e) => (e.state === 'configured' ? e.flush() : undefined)));
  await output.finalize();
  void sounds.cancel().catch(() => undefined);
  void pictures.cancel().catch(() => undefined);
  if (failure) throw failure as Error;
  scope.postMessage({ type: 'done', durationMs: origin === null ? 0 : Math.round(((heard - origin) / sampleRate) * 1000) });
}
