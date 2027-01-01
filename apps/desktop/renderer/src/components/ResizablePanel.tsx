import { useState, type ReactNode } from 'react';

/** A side panel whose inner edge can be dragged, or moved with the arrow keys. The width is remembered. */
export function ResizablePanel({ id, label, side, initial, min, max, children }: { id: string; label: string; side: 'left' | 'right'; initial: number; min: number; max: number; children: ReactNode }) {
  const clamp = (w: number): number => Math.round(Math.min(max, Math.max(min, w)));
  const [width, setWidth] = useState(() => clamp(Number(localStorage.getItem(`panel.${id}`)) || initial));
  const store = (w: number): void => localStorage.setItem(`panel.${id}`, String(clamp(w)));
  const sign = side === 'left' ? 1 : -1;
  const handle = (
    <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label={`Resize ${label}`} aria-valuenow={width} aria-valuemin={min} aria-valuemax={max}
      className={`absolute inset-y-0 z-10 w-1.5 cursor-col-resize hover:bg-accent/50 ${side === 'left' ? '-right-[3px]' : '-left-[3px]'}`}
      onDoubleClick={() => { setWidth(initial); store(initial); }}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowRight' ? 16 : e.key === 'ArrowLeft' ? -16 : 0;
        if (step) { e.preventDefault(); e.stopPropagation(); const w = clamp(width + step * sign); setWidth(w); store(w); }
      }}
      onPointerDown={(e) => {
        const [start, from, target] = [e.clientX, width, e.currentTarget];
        target.setPointerCapture(e.pointerId);
        let last = from;
        const move = (m: PointerEvent): void => { last = clamp(from + (m.clientX - start) * sign); setWidth(last); };
        target.addEventListener('pointermove', move);
        target.addEventListener('lostpointercapture', () => { target.removeEventListener('pointermove', move); store(last); }, { once: true });
      }} />
  );
  return <aside aria-label={label} style={{ width }} className={`relative flex shrink-0 flex-col bg-panel ${side === 'left' ? 'border-r' : 'border-l'} border-line`}>{handle}{children}</aside>;
}
