import type { Graphic, GraphicConfig, LayerRect } from '@studio/shared';
import { useEffect, useState, type CSSProperties } from 'react';
import { FAMILIES } from '../ScriptureStage';
import { mediaUrl, useMedia } from './MediaContext';

const alpha = (colour: string, opacity: number): string => `${colour}${Math.round(opacity * 255).toString(16).padStart(2, '0')}`;
const MARGIN = '5%';
const PLACES: Record<Exclude<GraphicConfig['position'], 'custom'>, CSSProperties> = {
  'top-left': { top: MARGIN, left: MARGIN }, 'top-right': { top: MARGIN, right: MARGIN },
  center: { inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  'bottom-left': { bottom: '8%', left: MARGIN }, 'bottom-right': { bottom: '8%', right: MARGIN },
  'bottom-center': { bottom: '8%', left: MARGIN, right: MARGIN, display: 'flex', justifyContent: 'center' },
};
export const areaStyle = (r: LayerRect): CSSProperties => ({ left: `${r.x}%`, top: `${r.y}%`, width: `${r.width}%`, height: `${r.height}%` });

export const clock = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const parts = [Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0'));
  return s >= 3600 ? `${Math.floor(s / 3600)}:${parts.join(':')}` : parts.join(':');
};
function Countdown({ since, seconds }: { since: number | null; seconds: number }) {
  const left = (): number => (since === null ? seconds * 1000 : since + seconds * 1000 - Date.now());
  const [text, setText] = useState(() => clock(left()));
  useEffect(() => { setText(clock(left())); const timer = setInterval(() => setText(clock(left())), 100); return () => clearInterval(timer); }, [since, seconds]);
  return <span style={{ fontVariantNumeric: 'tabular-nums' }}>{text}</span>;
}

/** Custom HTML runs in a frame of its own with scripts, forms and navigation turned off. */
const page = (c: GraphicConfig): string => `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden;background:transparent;color:${c.textColour};font-family:sans-serif}</style>${c.html}`;

/** Draws one graphic over the picture. `since` is when it went live, or null in the editor. */
export function GraphicView({ graphic, since, leaving = false }: { graphic: Pick<Graphic, 'kind' | 'config'>; since: number | null; leaving?: boolean }) {
  const { kind, config: c } = graphic;
  const logo = useMedia(c.mediaId);
  const motion = c.animation === 'none' ? '' : ` graphic-${leaving ? 'out' : 'in'}-${c.animation}`;
  if (kind === 'html') return <iframe title="Custom graphic" data-testid="graphic" sandbox="" srcDoc={page(c)} className={`graphic${motion}`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0, background: 'transparent', colorScheme: 'normal' }} />;
  const text: CSSProperties = { fontFamily: FAMILIES[c.fontFamily], color: c.textColour, fontSize: `${c.size}cqh`, lineHeight: 1.2 };
  const background = alpha(c.backgroundColour, c.backgroundOpacity);
  if (kind === 'ticker') {
    const where: CSSProperties = c.position === 'custom' ? areaStyle(c.area) : c.position.startsWith('top') ? { top: 0, left: 0, right: 0 } : { bottom: 0, left: 0, right: 0 };
    return (
      <div data-testid="graphic" className={`graphic${motion}`} style={{ position: 'absolute', ...where, ...text, background, borderTop: `0.4cqh solid ${c.accentColour}`, padding: '0.35em 0', overflow: 'hidden', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center' }}>
        <span className="graphic-ticker" style={{ display: 'inline-block', paddingLeft: '100cqw', animationDuration: `${Math.max(8, 10 + c.text.length * 0.16)}s` }}>{c.text}</span>
      </div>
    );
  }
  const custom = c.position === 'custom';
  const inner = kind === 'logo' ? (
    logo ? <img src={mediaUrl(logo.id)} alt="" style={{ display: 'block', ...(custom ? { width: '100%', height: '100%', objectFit: 'contain' } : { width: `${c.size}cqw` }) }} /> : null
  ) : (
    <div style={{
      ...text, background, padding: '0.55em 0.9em', overflow: 'hidden', overflowWrap: 'break-word',
      ...(custom ? { width: '100%', height: '100%', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', justifyContent: 'center' } : { maxWidth: '90cqw' }),
      ...(kind === 'lower-third' ? { borderLeft: `0.9cqh solid ${c.accentColour}` } : { textAlign: 'center', borderBottom: `0.6cqh solid ${c.accentColour}` }),
    }}>
      {(c.text || kind !== 'countdown') && <div style={{ fontWeight: 650, whiteSpace: 'pre-line', ...(kind === 'countdown' ? { fontSize: '0.5em', opacity: 0.9 } : {}) }}>{c.text}</div>}
      {kind === 'countdown' && <div style={{ fontWeight: 700 }}><Countdown since={since} seconds={c.seconds} /></div>}
      {c.subtext && <div style={{ fontSize: kind === 'countdown' ? '0.4em' : '0.62em', color: c.accentColour, marginTop: '0.2em', whiteSpace: 'pre-line' }}>{c.subtext}</div>}
    </div>
  );
  return <div data-testid="graphic" className={`graphic${motion}`} style={{ position: 'absolute', ...(c.position === 'custom' ? areaStyle(c.area) : PLACES[c.position]) }}>{inner}</div>;
}
