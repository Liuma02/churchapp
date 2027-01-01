// Entry point of the phone server process. A flood of traffic here cannot slow the main process.
import type { ReceiverToServer, ServerToReceiver } from '@studio/shared';
import type { MessagePortMain } from 'electron';
import { PhoneServer } from '../phones/server';
import type { FromPhoneWorker, ToPhoneWorker } from '../phones/protocol';

const main = process.parentPort;
const tell = (message: FromPhoneWorker): void => main.postMessage(message);
let server: PhoneServer | null = null;
let receiver: MessagePortMain | null = null;
const adding = new Map<number, (id: number | null) => void>();
let nextRequest = 1;

main.on('message', ({ data, ports }: { data: ToPhoneWorker; ports: MessagePortMain[] }) => {
  switch (data.type) {
    case 'start':
      server = new PhoneServer({
        ...data.config,
        toReceiver: (message: ServerToReceiver) => receiver?.postMessage(message),
        addPhone: (phone) => new Promise((resolve, reject) => {
          const request = nextRequest++;
          adding.set(request, (id) => { adding.delete(request); if (id === null) reject(new Error('The phone could not be saved')); else resolve({ id }); });
          tell({ type: 'add', request, ...phone });
        }),
        onSeen: (phoneId) => tell({ type: 'seen', phoneId }),
      });
      server.start().then(() => tell({ type: 'ready' }), (error: Error) => tell({ type: 'error', message: error.message }));
      break;
    case 'receiver':
      receiver?.close();
      receiver = ports[0] ?? null;
      receiver?.on('message', (event) => server?.fromReceiver(event.data as ReceiverToServer));
      receiver?.start();
      break;
    case 'pair-start': if (server) tell({ type: 'pairing', ...server.startPairing() }); break;
    case 'pair-stop': server?.stopPairing(); break;
    case 'forget': server?.forget(data.phoneId); break;
    case 'certificate': server?.setCertificate(data.key, data.cert); break;
    case 'added': adding.get(data.request)?.(data.id); break;
    case 'stop': void (server?.stop() ?? Promise.resolve()).finally(() => process.exit(0));
  }
});
