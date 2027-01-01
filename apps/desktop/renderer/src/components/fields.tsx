import type { LayerRect } from '@studio/shared';
import type { ReactNode } from 'react';

/** One labelled line in an editor. */
export const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="flex min-h-7 items-center gap-3"><span className="w-28 shrink-0 text-ink-soft">{label}</span>{children}</label>;

export function Slider({ label, value, min, max, step, onChange, unit = '' }: { label: string; value: number; min: number; max: number; step: number; onChange: (n: number) => void; unit?: string }) {
  return <Field label={label}><input type="range" aria-label={label} className="min-w-0 flex-1 accent-(--accent)" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} /><span className="w-12 text-right tabular-nums">{value}{unit}</span></Field>;
}
export function Colour({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) {
  return <Field label={label}><input type="color" aria-label={label} className="h-6 w-10 rounded border border-line-strong bg-transparent" value={value} onChange={(e) => onChange(e.target.value)} /><span className="tabular-nums text-ink-faint">{value}</span></Field>;
}
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: ReadonlyArray<readonly [T, string]>; onChange: (v: T) => void }) {
  return <Field label={label}><select className="field min-w-0 flex-1" aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>{options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select></Field>;
}
export function Check({ label, text, checked, onChange }: { label: string; text?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return <Field label={label}><input type="checkbox" aria-label={text ?? label} className="accent-(--accent)" checked={checked} onChange={(e) => onChange(e.target.checked)} />{text && <span className="text-ink-soft">{text}</span>}</Field>;
}

const PLACES: ReadonlyArray<readonly [string, LayerRect]> = [
  ['Full screen', { x: 0, y: 0, width: 100, height: 100 }], ['Top half', { x: 0, y: 0, width: 100, height: 50 }], ['Bottom half', { x: 0, y: 50, width: 100, height: 50 }],
  ['Bottom third', { x: 0, y: 66, width: 100, height: 34 }], ['Left half', { x: 0, y: 0, width: 50, height: 100 }], ['Right half', { x: 50, y: 0, width: 50, height: 100 }],
  ['Centre box', { x: 15, y: 15, width: 70, height: 70 }], ['Corner, top right', { x: 68, y: 4, width: 28, height: 28 }], ['Corner, bottom right', { x: 68, y: 68, width: 28, height: 28 }],
];
/** Common places, with exact numbers beside them for anything else. */
export function PlaceFields({ rect, onChange }: { rect: LayerRect; onChange: (rect: LayerRect) => void }) {
  const same = PLACES.find(([, r]) => (['x', 'y', 'width', 'height'] as const).every((k) => r[k] === rect[k]));
  const limits = { x: [-100, 200], y: [-100, 200], width: [1, 200], height: [1, 200] } as const;
  return <>
    <Field label="Place"><select aria-label="Place" className="field min-w-0 flex-1" value={same?.[0] ?? ''} onChange={(e) => { const found = PLACES.find(([n]) => n === e.target.value); if (found) onChange(found[1]); }}>{!same && <option value="">Custom</option>}{PLACES.map(([n]) => <option key={n}>{n}</option>)}</select></Field>
    <div className="flex min-h-7 items-center gap-3"><span className="w-28 shrink-0 text-ink-soft">Left, top, size</span>
      <div className="grid min-w-0 flex-1 grid-cols-4 gap-1">{(['x', 'y', 'width', 'height'] as const).map((k) => (
        <input key={k} type="number" aria-label={{ x: 'Left', y: 'Top', width: 'Width', height: 'Height' }[k]} title={{ x: 'Left', y: 'Top', width: 'Width', height: 'Height' }[k]} className="field w-full !px-1.5 tabular-nums" min={limits[k][0]} max={limits[k][1]} step={1} value={rect[k]}
          onChange={(e) => { const n = e.target.valueAsNumber; if (n >= limits[k][0] && n <= limits[k][1]) onChange({ ...rect, [k]: n }); }} />
      ))}</div>
    </div>
  </>;
}
