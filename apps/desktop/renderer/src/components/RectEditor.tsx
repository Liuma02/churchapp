import type { LayerRect } from '@studio/shared';
import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
type Handle = (typeof HANDLES)[number];
const SNAP = 1.2;
const MIN = 5;
const round = (n: number): number => Math.round(n * 10) / 10;
/** Edges and centres that pull a box into place. */
const snap = (value: number, size: number): number => {
  for (const [edge, target] of [[value, 0], [value, 50], [value + size, 100], [value + size, 50], [value + size / 2, 50]] as const) if (Math.abs(edge - target) < SNAP) return value + target - edge;
  return value;
};

export function changeRect(rect: LayerRect, handle: Handle | 'move', dx: number, dy: number, snapping = true): LayerRect {
  if (handle === 'move') {
    const [x, y] = [rect.x + dx, rect.y + dy];
    return { ...rect, x: round(snapping ? snap(x, rect.width) : x), y: round(snapping ? snap(y, rect.height) : y) };
  }
  let { x, y, width, height } = rect;
  const edge = (value: number): number => (snapping ? ([0, 50, 100].find((t) => Math.abs(t - value) < SNAP) ?? value) : value);
  if (handle.includes('e')) width = Math.max(MIN, edge(x + width + dx) - x);
  if (handle.includes('s')) height = Math.max(MIN, edge(y + height + dy) - y);
  if (handle.includes('w')) { const right = x + width; x = Math.min(right - MIN, edge(x + dx)); width = right - x; }
  if (handle.includes('n')) { const bottom = y + height; y = Math.min(bottom - MIN, edge(y + dy)); height = bottom - y; }
  return { x: round(x), y: round(y), width: round(width), height: round(height) };
}

/** A box over a picture that can be dragged, resized, or moved with the arrow keys (Shift resizes). */
export function RectEditor({ label, rect, onChange, onDone }: { label: string; rect: LayerRect; onChange: (rect: LayerRect) => void; onDone?: (rect: LayerRect) => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const drag = (e: PointerEvent<HTMLElement>, handle: Handle | 'move'): void => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const [target, box, start, from] = [e.currentTarget, frame.current!.getBoundingClientRect(), { x: e.clientX, y: e.clientY }, rect];
    target.setPointerCapture(e.pointerId);
    let last = from;
    const move = (m: globalThis.PointerEvent): void => { last = changeRect(from, handle, ((m.clientX - start.x) / box.width) * 100, ((m.clientY - start.y) / box.height) * 100, !m.altKey); onChange(last); };
    target.addEventListener('pointermove', move);
    target.addEventListener('lostpointercapture', () => { target.removeEventListener('pointermove', move); if (last !== from) onDone?.(last); }, { once: true });
  };
  const onKey = (e: KeyboardEvent): void => {
    const [dx, dy] = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key] ?? [0, 0];
    if (!dx && !dy) return;
    e.preventDefault();
    e.stopPropagation();
    const next = changeRect(rect, e.shiftKey ? 'se' : 'move', dx, dy, false);
    onChange(next);
    onDone?.(next);
  };
  return (
    <div ref={frame} className="absolute inset-0 overflow-hidden">
      <div role="group" tabIndex={0} aria-label={`${label}. Drag to move, or use the arrow keys. Shift with an arrow key resizes.`} data-testid="rect-editor" onPointerDown={(e) => drag(e, 'move')} onKeyDown={onKey}
        className="absolute cursor-move touch-none border border-accent outline outline-1 outline-black/50 focus-visible:border-2" style={{ left: `${rect.x}%`, top: `${rect.y}%`, width: `${rect.width}%`, height: `${rect.height}%` }}>
        {HANDLES.map((h) => (
          <span key={h} data-handle={h} onPointerDown={(e) => drag(e, h)} className="absolute size-2.5 touch-none border border-black/60 bg-accent"
            style={{ cursor: `${h}-resize`, left: h.includes('w') ? -1 : h.includes('e') ? 'auto' : 'calc(50% - 5px)', right: h.includes('e') ? -1 : 'auto', top: h.includes('n') ? -1 : h.includes('s') ? 'auto' : 'calc(50% - 5px)', bottom: h.includes('s') ? -1 : 'auto' }} />
        ))}
      </div>
    </div>
  );
}
