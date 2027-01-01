import { phoneIdOf, type PairedPhone, type PhoneCommand, type AudioChannel, type PhoneControl, type PhoneStatus, type ReceiverControl, type PhonesState } from '@studio/shared';
import { MessageChannelMain, safeStorage, utilityProcess, type UtilityProcess } from 'electron';
import { EventEmitter } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import type { DatabaseClient } from '../services/databaseClient';
import { createHiddenWindow, type HiddenWindow } from '../windows/hidden';
import { findAdb, forward, listDevices, openOnPhone } from './adb';
import { localAddresses } from './addresses';
import { fingerprintOf, refreshIdentity, type Identity } from './certificate';
import type { FromPhoneWorker, ToPhoneWorker } from './protocol';

const NETWORK_CHECK_MS = 5000;
const OFFLINE: Omit<PhoneStatus, 'id'> = { status: 'offline', connection: null, app: null, cameras: [], cameraId: null, width: 0, height: 0, frameRate: 0, latencyMs: null, bitrateKbps: 0, lossPercent: 0, quality: null, sound: null, heldMs: null, problem: null };

interface Paths { worker: string; page: string; identity: string }

/** Runs the local receiver for phone cameras. Nothing listens on the network until the operator turns this on. */
export class PhoneManager extends EventEmitter<{ state: [PhonesState]; library: []; receiver: [] }> {
  receiver: HiddenWindow | null = null;
  private worker: UtilityProcess | null = null;
  private timer: NodeJS.Timeout | null = null;
  private identity: Identity | null = null;
  private phones: PairedPhone[] = [];
  private live = new Map<number, PhoneStatus>();
  private wanted = false;
  private token: { token: string; expiresAt: number } | null = null;
  private chosen: string | null = null;
  private usbMessage: string | null = null;
  private service: PhonesState['service'] = { status: 'off' };
  private addresses = localAddresses();
  readonly port: number;
  readonly usbPort: number;

  constructor(private readonly paths: Paths, private readonly database: DatabaseClient, port: number, private readonly host: string) {
    super();
    this.port = port;
    this.usbPort = port + 1;
  }

  getState(): PhonesState {
    const address = this.addresses.find((a) => a.address === this.chosen)?.address ?? this.addresses[0]?.address ?? null;
    return {
      service: this.service, addresses: this.addresses, address, port: this.port,
      pairing: this.token && address && this.identity ? { url: `https://${address}:${this.port}/#t=${this.token.token}&f=${fingerprintOf(this.identity.cert)}`, expiresAt: this.token.expiresAt } : null,
      phones: this.phones.map(({ secretHash: _, ...p }) => ({ ...p, ...OFFLINE, ...this.live.get(p.id) })),
      usb: { available: findAdb() !== null, message: this.usbMessage },
    };
  }

  async setEnabled(enabled: boolean): Promise<void> {
    if (enabled === this.wanted) return;
    this.wanted = enabled;
    if (enabled) await this.start(); else this.stop();
  }

  private async start(): Promise<void> {
    this.set({ status: 'starting' });
    const phones = await this.database.run('phones.list', undefined);
    if (!this.wanted) return;
    if (!phones.ok) { this.set({ status: 'error', message: phones.error.message }); return; }
    this.phones = phones.data;
    this.identity = this.loadIdentity();
    const worker = utilityProcess.fork(this.paths.worker, [], { serviceName: 'Production Studio Phone Cameras', stdio: 'inherit' });
    this.worker = worker;
    worker.on('message', (message: FromPhoneWorker) => void this.fromWorker(message));
    worker.on('exit', () => {
      if (this.worker !== worker) return;
      this.worker = null;
      this.token = null;
      this.live.clear();
      if (this.wanted && this.service.status === 'on') { console.error('[phones] the phone server ended and is being restarted'); this.closeReceiver(); setTimeout(() => { if (this.wanted && !this.worker) void this.start(); }, 1000); }
    });
    this.tell({ type: 'start', config: { host: this.host, port: this.port, usbPort: this.usbPort, pageFolder: this.paths.page, key: this.identity.key, cert: this.identity.cert, computer: hostname(), phones: this.phones.map((p) => ({ id: p.id, secretHash: p.secretHash })) } });
    this.openReceiver();
    this.timer = setInterval(() => this.checkNetwork(), NETWORK_CHECK_MS);
  }

  private stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const worker = this.worker;
    this.worker = null;
    worker?.postMessage({ type: 'stop' } satisfies ToPhoneWorker);
    if (worker) setTimeout(() => worker.kill(), 2000);
    this.closeReceiver();
    this.live.clear();
    this.token = null;
    this.set({ status: 'off' });
  }
  dispose(): void { this.wanted = false; this.stop(); }

  async handle(command: PhoneCommand): Promise<void> {
    switch (command.type) {
      case 'START_PAIRING': this.tell({ type: 'pair-start' }); break;
      case 'STOP_PAIRING': this.token = null; this.tell({ type: 'pair-stop' }); this.changed(); break;
      case 'SET_ADDRESS': this.chosen = command.address; this.changed(); break;
      case 'SELECT_CAMERA': this.control(command.phoneId, { type: 'configure', cameraId: command.cameraId }); break;
      case 'FORGET':
        this.control(command.phoneId, { type: 'forgotten' });
        this.tell({ type: 'forget', phoneId: command.phoneId });
        await this.database.run('phones.remove', { id: command.phoneId });
        this.phones = this.phones.filter((p) => p.id !== command.phoneId);
        this.live.delete(command.phoneId);
        this.emit('library');
        this.changed();
        break;
      case 'CONNECT_USB': await this.connectUsb();
    }
  }

  control(phoneId: number, control: PhoneControl): void { this.toReceiver(phoneId, control); }
  private toReceiver(phoneId: number, control: ReceiverControl): void { this.receiver?.send('receiver:control', { phoneId, control }); }

  /** Passes on the timing corrections set for each phone's sound. */
  setSync(channels: AudioChannel[]): void {
    this.sync = new Map(channels.flatMap((c) => { const id = phoneIdOf(c.deviceId ?? ''); return id === null ? [] : [[id, c.syncMs] as const]; }));
    for (const [id, ms] of this.sync) this.toReceiver(id, { type: 'sync', ms });
  }
  private sync = new Map<number, number>();

  /** The receiver page reports what it measures for each phone. */
  setStatuses(statuses: PhoneStatus[]): void {
    this.live = new Map(statuses.map((s) => [s.id, s]));
    this.changed();
  }

  /** Called when the receiver page is ready, and again if it had to be rebuilt. */
  receiverReady(): void {
    if (!this.worker || !this.receiver) return;
    const { port1, port2 } = new MessageChannelMain();
    this.worker.postMessage({ type: 'receiver' } satisfies ToPhoneWorker, [port1]);
    this.receiver.port('server', port2);
    for (const [id, ms] of this.sync) this.toReceiver(id, { type: 'sync', ms });
    this.emit('receiver');
  }

  private async connectUsb(): Promise<void> {
    const adb = findAdb();
    const say = (message: string | null): void => { this.usbMessage = message; this.changed(); };
    if (!adb) { say('Android platform tools (adb) are not installed on this computer.'); return; }
    if (this.service.status !== 'on') { say('Turn on phone cameras first.'); return; }
    try {
      say('Looking for a phone');
      const devices = await listDevices(adb);
      const ready = devices.find((d) => d.state === 'device');
      if (!ready) {
        say(devices.some((d) => d.state === 'unauthorized') ? 'Unlock the phone and allow USB debugging for this computer, then try again.' : 'No Android phone was found. Turn on USB debugging on the phone and connect the cable.');
        return;
      }
      await forward(adb, ready.serial, this.usbPort);
      const paired = new Promise<{ token: string }>((resolve, reject) => { this.waiting = resolve; setTimeout(() => reject(new Error('The computer did not make a pairing code.')), 5000); });
      this.tell({ type: 'pair-start' });
      const { token } = await paired;
      const opened = await openOnPhone(adb, ready.serial, `http://localhost:${this.usbPort}/#t=${token}`);
      say(`Opened the camera ${opened === 'native' ? 'app' : 'page'} on ${ready.model}. Allow the camera on the phone.`);
    } catch (error) { say(error instanceof Error ? error.message : String(error)); }
  }
  private waiting: ((pairing: { token: string; expiresAt: number }) => void) | null = null;

  private async fromWorker(message: FromPhoneWorker): Promise<void> {
    switch (message.type) {
      case 'ready': this.set({ status: 'on' }); break;
      case 'error': this.stop(); this.wanted = false; this.set({ status: 'error', message: message.message }); break;
      case 'pairing': this.token = { token: message.token, expiresAt: message.expiresAt }; this.waiting?.(this.token); this.waiting = null; this.changed(); break;
      case 'add': {
        const added = await this.database.run('phones.add', { name: message.name, platform: message.platform, secretHash: message.secretHash });
        if (added.ok) this.phones.push(added.data);
        this.token = null;
        this.tell({ type: 'added', request: message.request, id: added.ok ? added.data.id : null });
        this.emit('library');
        this.changed();
        break;
      }
      case 'seen': void this.database.run('phones.seen', { id: message.phoneId });
    }
  }

  private openReceiver(): void {
    this.receiver = createHiddenWindow('receiver', { width: 320, height: 200 }, () => {
      console.error('[phones] the receiver page ended and is being rebuilt');
      this.live.clear();
      this.changed();
      if (this.wanted) setTimeout(() => { if (this.wanted && this.worker) this.openReceiver(); }, 500);
    });
  }
  private closeReceiver(): void { this.receiver?.destroy(); this.receiver = null; }

  /** Follows the computer to a new network: new addresses go into the certificate and the pairing code. */
  private checkNetwork(): void {
    const now = localAddresses();
    if (JSON.stringify(now) === JSON.stringify(this.addresses)) return;
    this.addresses = now;
    const next = refreshIdentity(this.identity, now.map((a) => a.address));
    if (next !== this.identity) { this.saveIdentity(next); this.tell({ type: 'certificate', key: next.key, cert: next.cert }); }
    this.changed();
  }

  private loadIdentity(): Identity {
    let stored: Identity | null = null;
    try {
      const raw = readFileSync(this.paths.identity);
      stored = JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString()) as Identity;
    } catch { /* first use */ }
    const identity = refreshIdentity(stored, this.addresses.map((a) => a.address));
    if (identity !== stored) this.saveIdentity(identity);
    return identity;
  }
  /** Encrypted for this Windows user, so the private key is of no use if the file is copied. */
  private saveIdentity(identity: Identity): void {
    this.identity = identity;
    const text = JSON.stringify(identity);
    writeFileSync(this.paths.identity, safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(text) : text);
  }

  private tell(message: ToPhoneWorker): void { this.worker?.postMessage(message); }
  private set(service: PhonesState['service']): void { this.service = service; this.changed(); }
  private changed(): void { this.emit('state', this.getState()); }
}
