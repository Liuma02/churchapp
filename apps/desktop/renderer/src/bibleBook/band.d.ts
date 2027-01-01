export interface BandColours { deep: string; mid: string; light: string; sheen: string }
export const themes: Record<string, BandColours & { name: string }>;
export function themeFrom(hex: string): BandColours;
export function paintBand(canvas: HTMLCanvasElement, colours: BandColours, height: number): void;
