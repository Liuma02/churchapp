// Entry point of the virtual camera process. It writes the programme picture into the shared memory
// that OBS Studio's own camera driver reads, so programs such as Zoom see it as a webcam.
// The layout follows shared-memory-queue.c in OBS Studio 32.
import koffi from 'koffi';

const NAME = 'OBSVirtualCamVideo';
const HEADER = 80;
const FRAME_HEADER = 32;
const STATE = { starting: 1, ready: 2, stopping: 3 } as const;
const align = (n: number): number => (n + 31) & ~31;
const [width, height] = (process.argv[2] ?? '1280x720').split('x').map(Number) as [number, number];
const frameSize = (width * height * 3) / 2;
const INTERVAL_MS = 1000 / 30;

const kernel = koffi.load('kernel32.dll');
const createMapping = kernel.func('void* __stdcall CreateFileMappingW(intptr_t file, void* security, uint32_t protect, uint32_t high, uint32_t low, str16 name)');
const openMapping = kernel.func('void* __stdcall OpenFileMappingW(uint32_t access, bool inherit, str16 name)');
const mapView = kernel.func('uintptr_t __stdcall MapViewOfFile(void* mapping, uint32_t access, uint32_t high, uint32_t low, size_t size)');
const unmapView = kernel.func('bool __stdcall UnmapViewOfFile(uintptr_t address)');
const closeHandle = kernel.func('bool __stdcall CloseHandle(void* handle)');
const copy = kernel.func('void __stdcall RtlMoveMemory(uintptr_t target, const void* source, size_t size)');

const fail = (message: string): never => { process.parentPort.postMessage({ type: 'error', message }); process.exit(1); };
const existing = openMapping(4, false, NAME);
if (existing) { closeHandle(existing); fail('OBS Studio is already using its virtual camera. Stop it in OBS, then try again.'); }

const offsets: number[] = [];
let size = align(HEADER);
for (let i = 0; i < 3; i += 1) { offsets.push(size); size = align(size + frameSize + FRAME_HEADER); }
const mapping = createMapping(-1, null, 4, 0, size, NAME);
const view = mapping ? mapView(mapping, 0xf001f, 0, 0, 0) : 0;
if (!view) fail('Windows refused the memory the virtual camera needs.');
const base = BigInt(view);
const put = (offset: number, data: Buffer): void => copy(base + BigInt(offset), data, data.length);
const word = Buffer.alloc(4);
const putWord = (offset: number, value: number): void => { word.writeUInt32LE(value >>> 0); put(offset, word); };

const header = Buffer.alloc(HEADER);
header.writeUInt32LE(STATE.starting, 8);
offsets.forEach((o, i) => header.writeUInt32LE(o, 12 + 4 * i));
header.writeUInt32LE(width, 28);
header.writeUInt32LE(height, 32);
header.writeBigUInt64LE(333_333n, 40); // frame interval in 100 ns units
put(0, header);

let latest = Buffer.alloc(frameSize, 16);
latest.fill(128, width * height); // black until the first picture arrives
let written = 0;
const stamp = Buffer.alloc(8);
// The driver treats ten repeats without a new index as a stopped source, so a still picture is written again.
const timer = setInterval(() => {
  written += 1;
  putWord(0, written);
  const offset = offsets[written % 3]!;
  stamp.writeBigUInt64LE(process.hrtime.bigint());
  put(offset, stamp);
  put(offset + FRAME_HEADER, latest);
  putWord(4, written);
  putWord(8, STATE.ready);
}, INTERVAL_MS);

process.parentPort.on('message', ({ data, ports }) => {
  if (data === 'stop') {
    clearInterval(timer);
    putWord(8, STATE.stopping);
    unmapView(view);
    closeHandle(mapping);
    process.exit(0);
  }
  const port = ports[0];
  port?.on('message', ({ data: frame }: { data: ArrayBuffer | null }) => { if (frame?.byteLength === frameSize) latest = Buffer.from(frame); });
  port?.start();
});
process.parentPort.postMessage({ type: 'ready' });
