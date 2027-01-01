import type { Platform } from '@studio/shared';

/** Messages between the main process and the phone server process. */
export interface PhoneWorkerConfig { host: string; port: number; usbPort: number; pageFolder: string; key: string; cert: string; computer: string; phones: Array<{ id: number; secretHash: string }> }
export type ToPhoneWorker =
  | { type: 'pair-start' } | { type: 'pair-stop' } | { type: 'forget'; phoneId: number }
  | { type: 'certificate'; key: string; cert: string }
  | { type: 'added'; request: number; id: number | null }
  | { type: 'receiver' } // carries the port to the receiver page
  | { type: 'start'; config: PhoneWorkerConfig } | { type: 'stop' };
export type FromPhoneWorker =
  | { type: 'ready' } | { type: 'error'; message: string }
  | { type: 'pairing'; token: string; expiresAt: number }
  | { type: 'add'; request: number; name: string; platform: Platform; secretHash: string }
  | { type: 'seen'; phoneId: number };
