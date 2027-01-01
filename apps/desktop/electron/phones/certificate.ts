import { X509Certificate, createHash, createPublicKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

// Phones only allow camera access on an https page, so the receiver needs a certificate. There is no
// outside authority on a local network; this makes a self-signed one, on this computer, for its own addresses.

const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  if (body.length < 128) return Buffer.concat([Buffer.from([tag, body.length]), body]);
  const length = Buffer.from(body.length.toString(16).padStart(body.length > 0xff ? 4 : 2, '0'), 'hex');
  return Buffer.concat([Buffer.from([tag, 0x80 | length.length]), length, body]);
};
const sequence = (...parts: Buffer[]): Buffer => tlv(0x30, ...parts);
const oid = (text: string): Buffer => {
  const [a, b, ...rest] = text.split('.').map(Number) as [number, number, ...number[]];
  const bytes = [a * 40 + b];
  for (const n of rest) {
    const group = [n & 0x7f];
    for (let v = n >>> 7; v > 0; v >>>= 7) group.unshift((v & 0x7f) | 0x80);
    bytes.push(...group);
  }
  return tlv(0x06, Buffer.from(bytes));
};
const integer = (bytes: Buffer): Buffer => tlv(0x02, bytes[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), bytes]) : bytes);
const time = (d: Date): Buffer => tlv(0x17, Buffer.from(`${d.toISOString().slice(2, 19).replace(/[-:T]/g, '')}Z`));
const extension = (id: string, value: Buffer, critical = false): Buffer => sequence(oid(id), ...(critical ? [tlv(0x01, Buffer.from([0xff]))] : []), tlv(0x04, value));

export interface Identity { key: string; cert: string; addresses: string[] }

/** Of the public key, which stays the same when the certificate is renewed for a new address. The Android app checks it. */
export const fingerprintOf = (cert: string): string => createHash('sha256').update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('hex');

export function createIdentity(addresses: string[], key?: string, now = new Date()): Identity {
  const privateKey = key ?? generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } }).privateKey;
  const publicKey = publicFrom(privateKey);
  const algorithm = sequence(oid('1.2.840.113549.1.1.11'), tlv(0x05));
  const name = sequence(tlv(0x31, sequence(oid('2.5.4.3'), tlv(0x0c, Buffer.from('Production Studio (this computer)')))));
  const names = tlv(0x30, tlv(0x82, Buffer.from('localhost')), ...['127.0.0.1', ...addresses].map((a) => tlv(0x87, Buffer.from(a.split('.').map(Number)))));
  const serial = randomBytes(16);
  serial[0] = (serial[0]! & 0x7f) | 0x40;
  const body = sequence(
    tlv(0xa0, integer(Buffer.from([2]))), integer(serial), algorithm, name,
    // Apple devices refuse server certificates valid for more than 825 days.
    sequence(time(new Date(now.getTime() - 86_400_000)), time(new Date(now.getTime() + 800 * 86_400_000))),
    name, publicKey,
    tlv(0xa3, sequence(
      extension('2.5.29.19', sequence(), true),
      extension('2.5.29.15', tlv(0x03, Buffer.from([5, 0xa0])), true), // digital signature, key encipherment
      extension('2.5.29.37', sequence(oid('1.3.6.1.5.5.7.3.1'))),
      extension('2.5.29.17', names),
    )),
  );
  const der = sequence(body, algorithm, tlv(0x03, Buffer.from([0]), sign('sha256', body, privateKey)));
  const cert = `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/(.{64})/g, '$1\n').trimEnd()}\n-----END CERTIFICATE-----\n`;
  return { key: privateKey, cert, addresses };
}

const publicFrom = (privateKey: string): Buffer => createPublicKey(privateKey).export({ type: 'spki', format: 'der' });

/** Keeps a working certificate; makes a new one, with the same key, when an address is missing or it is near its end. */
export function refreshIdentity(current: Identity | null, addresses: string[], now = new Date()): Identity {
  if (current) {
    try {
      const left = Date.parse(new X509Certificate(current.cert).validTo) - now.getTime();
      if (left > 30 * 86_400_000 && addresses.every((a) => current.addresses.includes(a))) return current;
      // Addresses used before are kept, so a phone that goes back to an old network still matches.
      return createIdentity([...new Set([...addresses, ...current.addresses])].slice(0, 20), current.key, now);
    } catch { /* unreadable: start again */ }
  }
  return createIdentity(addresses, undefined, now);
}
