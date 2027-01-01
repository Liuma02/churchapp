import type { StudioApi } from '../../../electron/preload/operator';
import type { EngineApi } from '../../../electron/preload/engine';
import type { ReceiverApi } from '../../../electron/preload/receiver';
import type { OutputApi } from '../../../electron/preload/output';

declare global {
  interface Window { studio: StudioApi; studioOutput: OutputApi; studioEngine: EngineApi; studioReceiver: ReceiverApi }
}
