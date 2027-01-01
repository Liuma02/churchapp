// Takes encoded pictures from WebRTC before they are decoded, and hands them to the receiver page.
interface EncodedMetadata { mimeType?: string; width?: number; height?: number }
interface Transformer { readable: ReadableStream<{ type: 'key' | 'delta'; timestamp: number; data: ArrayBuffer; getMetadata(): EncodedMetadata }>; sendKeyFrameRequest(): Promise<void> }
const scope = self as unknown as { onrtctransform: (e: { transformer: Transformer }) => void; onmessage: (e: MessageEvent) => void; postMessage(message: unknown, transfer: Transferable[]): void };

let transformer: Transformer | null = null;
scope.onmessage = () => { transformer?.sendKeyFrameRequest().catch(() => undefined); };
scope.onrtctransform = (event) => {
  transformer = event.transformer;
  void (async () => {
    const reader = event.transformer.readable.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      const { mimeType, width, height } = value.getMetadata();
      const data = value.data.slice(0);
      scope.postMessage({ key: value.type === 'key', timestamp: value.timestamp, mimeType, width, height, data }, [data]);
    }
  })();
};
