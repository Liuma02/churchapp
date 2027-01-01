import { phoneInfoSchema, type Platform, type ServerToReceiver, type ReceiverToServer } from '@studio/shared';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer, type Server as SecureServer } from 'node:https';
import { join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';

const MAX_BODY = 200_000;
const MAX_FRAME = 4_000_000;
const PAIRING_MS = 10 * 60_000;
const ATTEMPTS_PER_MINUTE = 20;
const FILES: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/phone.js': ['phone.js', 'text/javascript; charset=utf-8'],
  '/mic.js': ['mic.js', 'text/javascript; charset=utf-8'],
  '/phone.css': ['phone.css', 'text/css; charset=utf-8'],
};
const pairSchema = z.object({ token: z.string().max(100), name: z.string().trim().min(1).max(80), platform: z.enum(['android', 'iphone', 'other']) });
const connectSchema = z.object({ sdp: z.string().min(10).max(100_000), info: phoneInfoSchema });
export const hashSecret = (secret: string): string => createHash('sha256').update(secret).digest('hex');
const same = (a: string, b: string): boolean => { const [x, y] = [Buffer.from(a), Buffer.from(b)]; return x.length === y.length && timingSafeEqual(x, y); };

export interface PhoneServerOptions {
  /** The address the secure server listens on. */
  host: string; port: number; usbPort: number; pageFolder: string; key: string; cert: string;
  computer: string;
  phones: Array<{ id: number; secretHash: string }>;
  addPhone: (phone: { name: string; platform: Platform; secretHash: string }) => Promise<{ id: number }>;
  toReceiver: (message: ServerToReceiver, transfer?: ArrayBuffer) => void;
  onSeen?: (phoneId: number) => void;
  onPaired?: () => void;
  answerTimeoutMs?: number;
}

/**
 * The local meeting point for phones. It serves the camera page, pairs phones, and passes each phone's WebRTC
 * offer to the receiver. Video over Wi-Fi goes straight from phone to receiver and never through here.
 * A second server on the loopback address takes video from phones on a USB cable, through `adb reverse`.
 */
export class PhoneServer {
  private readonly secure: SecureServer;
  private readonly local: Server;
  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME, perMessageDeflate: false });
  private readonly cable = new Map<number, WebSocket>();
  private readonly answers = new Map<number, (sdp: string | null) => void>();
  private phones: Map<number, string>;
  private pairing: { token: string; expiresAt: number } | null = null;
  private attempts: number[] = [];
  private nextRequest = 1;

  constructor(private readonly options: PhoneServerOptions) {
    this.phones = new Map(options.phones.map((p) => [p.id, p.secretHash]));
    const listener = (viaCable: boolean) => (request: IncomingMessage, response: ServerResponse): void => {
      this.route(request, response, viaCable).catch((error: unknown) => {
        const status = error instanceof HttpError ? error.status : 500;
        if (status === 500) console.error('[phones]', error);
        if (!response.headersSent) this.json(response, status, { error: error instanceof HttpError ? error.message : 'The computer could not do that.' });
      });
    };
    this.secure = createHttpsServer({ key: options.key, cert: options.cert, minVersion: 'TLSv1.2' }, listener(false));
    this.local = createHttpServer(listener(true));
    this.local.on('upgrade', (request, socket, head) => {
      if (!isLoopback(request) || request.url !== '/usb') { socket.destroy(); return; }
      this.sockets.handleUpgrade(request, socket, head, (ws) => this.acceptCable(ws));
    });
    for (const server of [this.secure, this.local]) { server.requestTimeout = 15_000; server.headersTimeout = 10_000; server.maxConnections = 50; }
  }

  async start(): Promise<void> {
    await listen(this.secure, this.options.port, this.options.host);
    try { await listen(this.local, this.options.usbPort, '127.0.0.1'); } catch (error) { this.secure.close(); throw error; }
  }
  async stop(): Promise<void> {
    for (const ws of this.sockets.clients) ws.terminate();
    for (const settle of this.answers.values()) settle(null);
    await Promise.all([this.secure, this.local].map((s) => new Promise<void>((resolve) => { s.close(() => resolve()); s.closeAllConnections(); })));
  }

  setCertificate(key: string, cert: string): void { this.secure.setSecureContext({ key, cert, minVersion: 'TLSv1.2' }); }

  startPairing(now = Date.now()): { token: string; expiresAt: number } {
    this.pairing = { token: randomBytes(16).toString('base64url'), expiresAt: now + PAIRING_MS };
    return this.pairing;
  }
  stopPairing(): void { this.pairing = null; }
  forget(phoneId: number): void {
    this.phones.delete(phoneId);
    this.cable.get(phoneId)?.close(4003, 'forgotten');
  }

  fromReceiver(message: ReceiverToServer): void {
    if (message.t === 'answer') this.answers.get(message.request)?.(message.sdp);
    else this.cable.get(message.phoneId)?.send(message.text);
  }

  private async route(request: IncomingMessage, response: ServerResponse, viaCable: boolean): Promise<void> {
    // A web page elsewhere could point its own name at this computer. Its name would not match, so it is refused.
    if (viaCable && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(request.headers.host ?? '')) throw new HttpError(403, 'Refused');
    if (request.headers['sec-fetch-site'] === 'cross-site' && request.method === 'POST') throw new HttpError(403, 'Refused');
    const path = (request.url ?? '/').split('?')[0]!;
    const file = FILES[path];
    if (request.method === 'GET' && file) {
      const body = await readFile(join(this.options.pageFolder, file[0]));
      response.writeHead(200, {
        'content-type': file[1], 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' ws://localhost:* ws://127.0.0.1:*; media-src 'self' blob:; img-src 'self' data:",
        'permissions-policy': 'camera=(self), microphone=(self)',
      });
      response.end(body);
      return;
    }
    if (request.method === 'GET' && path === '/api/hello') { this.json(response, 200, { app: 'Production Studio', computer: this.options.computer }); return; }
    if (request.method === 'POST' && path === '/api/pair') { await this.pair(request, response); return; }
    if (request.method === 'POST' && path === '/api/connect') { await this.connect(request, response); return; }
    throw new HttpError(404, 'Not found');
  }

  private async pair(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const now = Date.now();
    this.attempts = this.attempts.filter((t) => now - t < 60_000);
    if (this.attempts.length >= ATTEMPTS_PER_MINUTE) throw new HttpError(429, 'Too many attempts. Wait a minute, then try again.');
    this.attempts.push(now);
    const input = parse(pairSchema, await readJson(request));
    if (!this.pairing || this.pairing.expiresAt < now || !same(input.token, this.pairing.token)) throw new HttpError(403, 'This code has expired. Show a new one on the computer and scan it.');
    this.pairing = null; // each code pairs one phone
    const secret = randomBytes(32).toString('base64url');
    const { id } = await this.options.addPhone({ name: input.name, platform: input.platform, secretHash: hashSecret(secret) });
    this.phones.set(id, hashSecret(secret));
    this.options.onPaired?.();
    this.json(response, 200, { phoneId: id, secret, computer: this.options.computer });
  }

  private authenticate(credentials: string | undefined): number {
    const match = /^Bearer (\d{1,9})\.([\w-]{20,100})$/.exec(credentials ?? '');
    const id = Number(match?.[1]);
    const expected = this.phones.get(id);
    if (!match || !expected || !same(hashSecret(match[2]!), expected)) throw new HttpError(401, 'This phone is no longer paired. Scan a new code on the computer.');
    this.options.onSeen?.(id);
    return id;
  }

  private async connect(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const phoneId = this.authenticate(request.headers.authorization);
    const { sdp, info } = parse(connectSchema, await readJson(request));
    const id = this.nextRequest++;
    const answer = await new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => settle(null), this.options.answerTimeoutMs ?? 10_000);
      const settle = (value: string | null): void => { clearTimeout(timer); this.answers.delete(id); resolve(value); };
      this.answers.set(id, settle);
      this.options.toReceiver({ t: 'offer', request: id, phoneId, sdp, info });
    });
    if (!answer) throw new HttpError(503, 'The computer did not accept the video. Trying again.');
    this.json(response, 200, { sdp: answer });
  }

  /** First message: `{"auth":"Bearer id.secret"}`. Then text for control, and binary frames of
   *  one flag byte (1 = key frame), an 8-byte capture time in microseconds, and H.264 in Annex B form. A flag byte of 2 marks sound (see `readSound`). */
  private acceptCable(ws: WebSocket): void {
    let phoneId: number | null = null;
    const timer = setTimeout(() => ws.close(4001, 'no credentials'), 5000);
    ws.on('message', (data: Buffer, binary) => {
      if (phoneId === null) {
        clearTimeout(timer);
        try { phoneId = this.authenticate((JSON.parse(binary ? '' : data.toString()) as { auth?: string }).auth); } catch { ws.close(4003, 'not paired'); return; }
        this.cable.get(phoneId)?.close(4000, 'replaced');
        this.cable.set(phoneId, ws);
        this.options.toReceiver({ t: 'usb-open', phoneId });
        ws.send('{"type":"welcome"}');
      } else if (!binary) this.options.toReceiver({ t: 'usb-text', phoneId, text: data.toString().slice(0, 20_000) });
      else if (data[0] === 2) { const copy = new Uint8Array(data); this.options.toReceiver({ t: 'usb-sound', phoneId, data: copy.buffer }, copy.buffer); }
      else if (data.length > 9) {
        const copy = new Uint8Array(data.length - 9);
        copy.set(data.subarray(9));
        this.options.toReceiver({ t: 'usb-frame', phoneId, key: data[0] === 1, timestamp: Number(data.readBigUInt64BE(1)), data: copy.buffer }, copy.buffer);
      }
    });
    ws.on('close', () => {
      clearTimeout(timer);
      if (phoneId !== null && this.cable.get(phoneId) === ws) { this.cable.delete(phoneId); this.options.toReceiver({ t: 'usb-close', phoneId }); }
    });
    ws.on('error', () => ws.terminate());
  }

  private json(response: ServerResponse, status: number, body: unknown): void {
    response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    response.end(JSON.stringify(body));
  }
}

class HttpError extends Error { constructor(readonly status: number, message: string) { super(message); } }
const isLoopback = (r: IncomingMessage): boolean => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(r.socket.remoteAddress ?? '') && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(r.headers.host ?? '');
const parse = <T>(schema: z.ZodType<T>, value: unknown): T => { const r = schema.safeParse(value); if (!r.success) throw new HttpError(400, 'The phone sent something unexpected.'); return r.data; };
async function readJson(request: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > MAX_BODY) throw new HttpError(413, 'Too large');
    parts.push(part);
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new HttpError(400, 'The phone sent something unexpected.'); }
}
const listen = (server: Server | SecureServer, port: number, host: string): Promise<void> => new Promise((resolve, reject) => {
  server.once('error', (error: NodeJS.ErrnoException) => reject(error.code === 'EADDRINUSE' ? new Error(`Another program is using port ${port}, which phone cameras need.`) : error));
  server.listen(port, host, () => resolve());
});
