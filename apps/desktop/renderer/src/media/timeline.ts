/** The quickest journey of the last few seconds. Quick ones waited for nothing, so they show how the two clocks relate. */
export class Quickest {
  private now = Infinity;
  private before = Infinity;
  private since = 0;
  add(at: number, journey: number): number {
    // A clock that was set, or a counter that started again, makes everything before it useless.
    if (Math.abs(journey - this.value) > 5000) { this.now = Infinity; this.before = Infinity; this.since = at; }
    if (at - this.since > SPAN_MS) { this.before = this.now; this.now = Infinity; this.since = at; }
    if (journey < this.now) this.now = journey;
    return this.value;
  }
  get value(): number { return Math.min(this.now, this.before); }
}
const SPAN_MS = 4000;
const KEPT_MS = 8000;
/** Time to decode a picture, or to hand sound to the audio thread. */
const MARGIN_MS = 30;
const [LEAST_MS, MOST_MS] = [60, 350];
/** Slow enough for the sound to follow by playing imperceptibly faster or slower. */
const STEP_MS = 8;

interface Line { quickest: Quickest; waits: Array<{ at: number; ms: number }> }

/**
 * Works out when each picture and each piece of sound from one phone should play, so that things that happened
 * together play together. The phone counts time for each in its own way. What links them is the quickest journey
 * here, less the time the phone says it spent before sending. Both are then held long enough for the slow ones.
 */
export class Timeline {
  heldMs = 120;
  /** Above zero the sound is later, below zero the picture is. */
  correctionMs = 0;
  private picture: Line = { quickest: new Quickest(), waits: [] };
  private sound: Line = { quickest: new Quickest(), waits: [] };
  private stream = -1;
  private lastSound = -Infinity;
  private settled = false;

  /** All times are in milliseconds. `inPhoneMs` is from the lens to the moment of sending. */
  pictureDue(timestamp: number, arrived: number, inPhoneMs: number): number | null {
    const due = this.place(this.picture, timestamp, arrived, inPhoneMs) + Math.max(0, -this.correctionMs);
    return this.hasSound(arrived) ? due : null;
  }
  soundDue(stream: number, timestamp: number, arrived: number, inPhoneMs: number): number {
    if (stream !== this.stream) { this.stream = stream; this.sound = { quickest: new Quickest(), waits: [] }; }
    if (!this.hasSound(arrived)) this.settled = false;
    this.lastSound = arrived;
    return this.place(this.sound, timestamp, arrived, inPhoneMs) + Math.max(0, this.correctionMs);
  }
  hasSound(now: number): boolean { return now - this.lastSound < 1000; }

  private place(line: Line, timestamp: number, arrived: number, inPhoneMs: number): number {
    const journey = arrived - timestamp;
    const happened = timestamp + line.quickest.add(arrived, journey) - inPhoneMs;
    line.waits.push({ at: arrived, ms: arrived - happened });
    return happened + this.heldMs;
  }
  /** Called once a second: holds things only as long as the slowest few percent need. */
  adjust(now: number): void {
    let need = 0;
    for (const line of [this.picture, this.sound]) {
      line.waits = line.waits.filter((w) => now - w.at < KEPT_MS);
      const sorted = line.waits.map((w) => w.ms).sort((a, b) => a - b);
      need = Math.max(need, sorted[Math.floor(sorted.length * 0.97)] ?? 0);
    }
    const target = Math.min(MOST_MS, Math.max(LEAST_MS, need + MARGIN_MS));
    const change = target - this.heldMs;
    if (!this.settled || change > 60) { this.heldMs = target; this.settled = this.hasSound(now); } else this.heldMs += Math.max(-STEP_MS, Math.min(STEP_MS, change));
  }
}
