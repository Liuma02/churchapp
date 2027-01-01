import { ObjectDetector } from '@mediapipe/tasks-vision';
import loaderUrl from '@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.js?url';
import type { Area } from '../media/framing';

export interface PeopleQuestion { id: number; picture: ImageBitmap }
/** Boxes are in shares of the picture that was asked about. */
export interface PeopleAnswer { id: number; people?: Area[]; problem?: string }

// MediaPipe reports how it is used to Google. Nothing may leave this computer, so this worker can only read the
// detector's own two files. The content policy and the main process refuse other addresses as well.
const { fetch: read } = self;
self.fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  return url.startsWith('studio-media://people/') ? read(input, init) : Promise.resolve(new Response(null, { status: 204 }));
};

const LEAST_SCORE = 0.3;
const detector = ObjectDetector.createFromOptions(
  { wasmLoaderPath: new URL(loaderUrl, import.meta.url).href, wasmBinaryPath: 'studio-media://people/detector.wasm' },
  // The processor, not the graphics chip, which already draws every picture.
  { baseOptions: { modelAssetPath: 'studio-media://people/model.tflite', delegate: 'CPU' }, runningMode: 'IMAGE', categoryAllowlist: ['person'], scoreThreshold: LEAST_SCORE, maxResults: 20 },
);
detector.catch(() => undefined); // reported with the first question

self.onmessage = async ({ data: { id, picture } }: MessageEvent<PeopleQuestion>) => {
  try {
    const { detections } = (await detector).detect(picture);
    const people = detections.flatMap(({ boundingBox: b }) => (b ? [{ x: b.originX / picture.width, y: b.originY / picture.height, width: b.width / picture.width, height: b.height / picture.height }] : []));
    self.postMessage({ id, people } satisfies PeopleAnswer);
  } catch (error) { self.postMessage({ id, problem: error instanceof Error ? error.message : String(error) } satisfies PeopleAnswer); }
  finally { picture.close(); }
};
