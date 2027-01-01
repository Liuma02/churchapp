// Cuts the microphone into packets of 10 ms. It runs on the phone's audio thread, apart from the camera's work.
// Packet: 2, stream, 0, 0, sample rate (uint32), number of the first sample (float64), then 16-bit samples.
class Microphone extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.stream = processorOptions.stream;
    this.size = Math.round(sampleRate / 100);
    this.first = null;
    this.open();
  }
  open() { this.packet = new ArrayBuffer(16 + this.size * 2); this.samples = new Int16Array(this.packet, 16); this.filled = 0; this.peak = 0; }
  process([input]) {
    const channel = input[0];
    // Between two microphones there may be nothing at all; time still passes.
    for (let i = 0; i < 128; i += 1) {
      if (this.filled === 0) this.first = currentFrame + i;
      const sample = channel ? Math.max(-1, Math.min(1, channel[i])) : 0;
      if (Math.abs(sample) > this.peak) this.peak = Math.abs(sample);
      this.samples[this.filled] = Math.round(sample * 32767);
      this.filled += 1;
      if (this.filled < this.size) continue;
      const view = new DataView(this.packet);
      view.setUint8(0, 2);
      view.setUint8(1, this.stream);
      view.setUint32(4, sampleRate);
      view.setFloat64(8, this.first);
      this.port.postMessage({ packet: this.packet, peak: this.peak }, [this.packet]);
      this.open();
    }
    return true;
  }
}
registerProcessor('microphone', Microphone);
