import type { ServerToReceiver } from '@studio/shared';
import { X509Certificate } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { findAdb, parseDevices } from '../../apps/desktop/electron/phones/adb';
import { localAddresses } from '../../apps/desktop/electron/phones/addresses';
import { createIdentity, fingerprintOf, refreshIdentity } from '../../apps/desktop/electron/phones/certificate';
import { PhoneServer, hashSecret } from '../../apps/desktop/electron/phones/server';

const DAY = 86_400_000;
const identity = createIdentity(['192.168.1.20']);

describe('certificate', () => {
  it('is one that phones accept: right names, signed by its own key, under 825 days', () => {
    const c = new X509Certificate(identity.cert);
    expect(c.verify(c.publicKey)).toBe(true);
    expect(c.checkIP('192.168.1.20')).toBe('192.168.1.20');
    expect(c.checkHost('localhost')).toBe('localhost');
    expect(c.checkIP('192.168.1.21')).toBeUndefined();
    expect((Date.parse(c.validTo) - Date.parse(c.validFrom)) / DAY).toBeLessThan(825);
  });
  it('keeps its fingerprint when renewed for a new network, so paired phones still trust it', () => {
    expect(refreshIdentity(identity, ['192.168.1.20'])).toBe(identity);
    const moved = refreshIdentity(identity, ['10.0.0.5']);
    expect(moved.addresses).toEqual(['10.0.0.5', '192.168.1.20']);
    expect(fingerprintOf(moved.cert)).toBe(fingerprintOf(identity.cert));
    expect(refreshIdentity(identity, ['192.168.1.20'], new Date(Date.now() + 790 * DAY))).not.toBe(identity);
    expect(fingerprintOf(refreshIdentity({ key: 'broken', cert: 'broken', addresses: [] }, []).cert)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('finding phones and addresses', () => {
  it('reads the list of phones from adb', () => {
    expect(parseDevices('List of devices attached\r\nR5CX device product:b6q model:SM_F741B device:b6q\r\nXYZ unauthorized usb:1\r\n\r\n')).toEqual([{ serial: 'R5CX', state: 'device', model: 'SM F741B' }, { serial: 'XYZ', state: 'unauthorized', model: 'XYZ' }]);
    expect(parseDevices('List of devices attached\n\n')).toEqual([]);
    expect(findAdb({ PATH: 'C:\\nothing-here' })).toBeNull();
  });
  it('offers Wi-Fi first and leaves out virtual networks', () => {
    const at = (address: string, internal = false) => [{ address, family: 'IPv4' as const, internal, netmask: '', mac: '', cidr: null }];
    expect(localAddresses({ 'vEthernet (WSL)': at('172.20.0.1'), Ethernet: at('10.0.0.2'), 'Wi-Fi': at('192.168.1.20'), Lo: at('127.0.0.1', true), 'Local Area Connection': at('169.254.3.3') }).map((a) => a.address)).toEqual(['192.168.1.20', '10.0.0.2']);
  });
});

describe('phone server', () => {
  let server: PhoneServer;
  let heard: ServerToReceiver[];
  let port = 48_100;
  const info = { type: 'info', name: 'Phone', platform: 'android', app: 'browser', cameras: [], cameraId: null, width: 0, height: 0, frameRate: 0 };
  const open = async (): Promise<void> => {
    port += 2;
    heard = [];
    let id = 0;
    server = new PhoneServer({
      host: '127.0.0.1', port, usbPort: port + 1, pageFolder: 'resources/phone', key: identity.key, cert: identity.cert, computer: 'Desk', phones: [{ id: 7, secretHash: hashSecret('s'.repeat(43)) }],
      addPhone: async () => ({ id: (id += 1) + 100 }), toReceiver: (m) => { heard.push(m); if (m.t === 'offer' && m.sdp.startsWith('answer me')) server.fromReceiver({ t: 'answer', request: m.request, sdp: 'the answer' }); }, answerTimeoutMs: 150,
    });
    await server.start();
  };
  beforeEach(open);
  afterEach(() => server.stop());
  const send = (path: string, body?: unknown, headers: Record<string, string> = {}, secure = true): Promise<{ status: number; body: Record<string, unknown>; headers: NodeJS.Dict<string | string[]> }> => new Promise((resolve, reject) => {
    const text = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
    const r = (secure ? httpsRequest : httpRequest)({ host: '127.0.0.1', port: secure ? port : port + 1, path, method: text === undefined ? 'GET' : 'POST', headers, ...(secure ? { rejectUnauthorized: false } : {}) }, (response) => {
      let all = '';
      response.on('data', (d) => { all += d; }).on('end', () => { let parsed = {}; try { parsed = JSON.parse(all) as object; } catch { /* a page */ } resolve({ status: response.statusCode!, body: parsed as Record<string, unknown>, headers: response.headers }); });
    });
    r.on('error', reject);
    r.end(text);
  });
  const pair = (token: string): Promise<{ status: number; body: Record<string, unknown> }> => send('/api/pair', { token, name: 'Phone', platform: 'iphone' });
  const known = { authorization: `Bearer 7.${'s'.repeat(43)}` };

  it('serves only its own page, with a strict policy', async () => {
    const page = await send('/');
    expect(page.status).toBe(200);
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    for (const path of ['/../package.json', '/phone.js.map', '/%2e%2e/package.json', '/api/other']) expect((await send(path)).status, path).toBe(404);
  });
  it('serves the microphone script, and lets only its own page use the microphone', async () => {
    expect((await send('/mic.js')).status).toBe(200);
    expect(String((await send('/')).headers['permissions-policy'])).toContain('microphone=(self)');
  });
  it('pairs once for each code', async () => {
    expect((await pair('x'.repeat(22))).status).toBe(403); // no code is showing
    const { token } = server.startPairing();
    expect((await pair('x'.repeat(22))).status).toBe(403);
    const first = await pair(token);
    expect(first).toMatchObject({ status: 200, body: { phoneId: 101, computer: 'Desk' } });
    expect((await pair(token)).status).toBe(403);
    expect((await send('/api/connect', { sdp: 'answer me please', info }, { authorization: `Bearer 101.${String(first.body.secret)}` })).status).toBe(200);
  });
  it('refuses a code after ten minutes', async () => {
    const { token } = server.startPairing(Date.now() - 11 * 60_000);
    expect((await pair(token)).status).toBe(403);
  });
  it('slows down guessing', async () => {
    server.startPairing();
    const results: number[] = [];
    for (let i = 0; i < 22; i += 1) results.push((await pair('x'.repeat(22))).status);
    expect(results.filter((s) => s === 403)).toHaveLength(20);
    expect(results.at(-1)).toBe(429);
  });
  it('connects only phones that hold their secret', async () => {
    const body = { sdp: 'answer me please', info };
    expect(await send('/api/connect', body, known)).toMatchObject({ status: 200, body: { sdp: 'the answer' } });
    for (const authorization of ['', `Bearer 7.${'t'.repeat(43)}`, `Bearer 8.${'s'.repeat(43)}`, 'Bearer 7']) expect((await send('/api/connect', body, { authorization })).status, authorization).toBe(401);
    server.forget(7);
    expect((await send('/api/connect', body, known)).status).toBe(401);
  });
  it('reports a receiver that does not answer, and refuses bad or huge requests', async () => {
    expect((await send('/api/connect', { sdp: 'no reply to this', info }, known)).status).toBe(503);
    expect((await send('/api/connect', '{', known)).status).toBe(400);
    expect((await send('/api/connect', { sdp: 'answer me please', info: { ...info, name: '' } }, known)).status).toBe(400);
    expect((await send('/api/connect', 'x'.repeat(250_000), known).catch(() => ({ status: 413 }))).status).toBe(413);
  });
  it('refuses other names and other sites on the cable port', async () => {
    expect((await send('/api/hello', undefined, { host: 'localhost' }, false)).status).toBe(200);
    expect((await send('/api/hello', undefined, { host: 'evil.example' }, false)).status).toBe(403);
    expect((await send('/api/pair', {}, { host: 'localhost', 'sec-fetch-site': 'cross-site' }, false)).status).toBe(403);
  });

  const socket = (): Promise<WebSocket> => new Promise((resolve, reject) => { const ws = new WebSocket(`ws://localhost:${port + 1}/usb`, { family: 4 }); ws.once('open', () => resolve(ws)); ws.once('error', reject); });
  const closed = (ws: WebSocket): Promise<number> => new Promise((resolve) => ws.once('close', (code) => resolve(code)));
  it('takes video over the cable after checking the secret', async () => {
    const wrong = await socket();
    wrong.send('{"auth":"Bearer 7.wrongwrongwrongwrongwrong"}');
    expect(await closed(wrong)).toBe(4003);
    const early = await socket();
    early.send(Buffer.alloc(40));
    expect(await closed(early)).toBe(4003);
    expect(heard).toEqual([]);

    const ws = await socket();
    const welcome = new Promise((resolve) => ws.once('message', (d) => resolve(String(d))));
    ws.send(JSON.stringify({ auth: known.authorization }));
    expect(await welcome).toBe('{"type":"welcome"}');
    const frame = Buffer.alloc(12); frame[0] = 1; frame.writeBigUInt64BE(1_234_567n, 1); frame.set([7, 8, 9], 9);
    ws.send(frame);
    ws.send(Buffer.alloc(5)); // too short to be a picture
    await expect.poll(() => heard.length).toBe(2);
    expect(heard[1]).toMatchObject({ t: 'usb-frame', phoneId: 7, key: true, timestamp: 1_234_567 });
    expect([...new Uint8Array((heard[1] as { data: ArrayBuffer }).data)]).toEqual([7, 8, 9]);

    const again = await socket();
    const replaced = closed(ws);
    again.send(JSON.stringify({ auth: known.authorization }));
    expect(await replaced).toBe(4000);
    const forgotten = closed(again);
    await expect.poll(() => heard.filter((m) => m.t === 'usb-open').length).toBe(2);
    server.forget(7);
    expect(await forgotten).toBe(4003);
  });
});
