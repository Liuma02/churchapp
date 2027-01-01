import { useEffect, useRef } from 'react';
import { onLevels } from '../stores/production';

const FLOOR = -60;
const share = (db: number): number => Math.max(0, Math.min(100, ((db - FLOOR) / -FLOOR) * 100));

/** Level of one channel, or of the master. The thin line is the recent peak. */
export function Meter({ channel, label, vertical = false }: { channel: number | 'master'; label: string; vertical?: boolean }) {
  const bar = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let held = 0;
    let since = 0;
    return onLevels((levels) => {
      const level = channel === 'master' ? levels.master : levels.channels[channel];
      const [rms, peak] = [share(level?.rms ?? -90), share(level?.peak ?? -90)];
      const now = performance.now();
      if (peak >= held || now - since > 1500) { held = peak; since = now; }
      if (bar.current) bar.current.style.clipPath = vertical ? `inset(${100 - rms}% 0 0 0)` : `inset(0 ${100 - rms}% 0 0)`;
      if (line.current) line.current.style[vertical ? 'bottom' : 'left'] = `${Math.min(99, held)}%`;
      box.current?.setAttribute('aria-valuenow', String(Math.round(level?.peak ?? -90)));
    });
  }, [channel, vertical]);
  return (
    <div ref={box} role="meter" aria-label={label} aria-valuemin={-90} aria-valuemax={0} aria-valuenow={-90} className={`relative overflow-hidden rounded-sm bg-app ${vertical ? 'h-full w-2.5' : 'h-2 w-full'}`}>
      <div ref={bar} className="absolute inset-0" style={{ clipPath: 'inset(100%)', background: `linear-gradient(${vertical ? '0deg' : '90deg'}, var(--good) 0 70%, var(--accent) 70% 90%, var(--live) 90%)` }} />
      <div ref={line} className={`absolute bg-ink-soft ${vertical ? 'inset-x-0 h-px' : 'inset-y-0 w-px'}`} style={vertical ? { bottom: 0 } : { left: 0 }} />
    </div>
  );
}
