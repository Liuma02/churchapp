export interface Psalm { n: number; v: string[] }
/** Seconds from below the picture to lying open. */
export const TOP: number;
export class Book {
  constructor(canvas: HTMLCanvasElement, psalms: Psalm[], antialias?: boolean);
  size: number;
  /** The banner's share of the picture's height. */
  band: number;
  glow: number;
  time: number;
  readonly turning: boolean;
  setCover(leather: string, gold?: string): void;
  resize(width: number, height: number, ratio: number): void;
  turn(step: 1 | -1): void;
  advance(seconds: number): void;
  render(): void;
  dispose(): void;
}
