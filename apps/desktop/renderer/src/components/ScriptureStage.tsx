import { SCRIPTURE_SIZES, type LayerRect, type LiveSlide, type ScriptureSizes, type Theme } from '@studio/shared';
import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { mediaUrl, useMedia } from './stage/MediaContext';

export const FAMILIES: Record<Theme['fontFamily'], string> = {
  'Source Serif 4': "'Source Serif 4 Variable', Georgia, serif",
  Archivo: "'Archivo Variable', 'Segoe UI', sans-serif",
  Inter: "'Inter Variable', 'Segoe UI', sans-serif",
  Georgia: 'Georgia, serif',
  'Segoe UI': "'Segoe UI', sans-serif",
  Arial: 'Arial, sans-serif',
};
const JUSTIFY = { top: 'flex-start', middle: 'center', bottom: 'flex-end' } as const;
const MIN_FIT = 0.3;
/** Size of the book name and of its numbers, against the verse text. */
const REFERENCE_SIZE = 0.8;
/** Scripture over live video is smaller than scripture that has the screen to itself. */
const LOWER_SIZE = 0.62;
const SHADOWS = { none: 'none', soft: '0 0.05em 0.25em #0009', strong: '0 0.04em 0.08em #000d, 0 0.08em 0.4em #000c' } as const;
const alpha = (colour: string, opacity: number): string => `${colour}${Math.round(opacity * 255).toString(16).padStart(2, '0')}`;

/** Designs are drawn, not pictures, so they are sharp at any size and need no files. */
function Design({ theme: { design, accentColour: accent } }: { theme: Theme }) {
  const layer: CSSProperties = { position: 'absolute', inset: 0 };
  switch (design) {
    case 'glow': return <div style={{ ...layer, background: `radial-gradient(ellipse 75% 60% at 50% 108%, ${accent}66, transparent 70%), radial-gradient(ellipse 60% 45% at 50% -8%, ${accent}2e, transparent 70%)` }} />;
    case 'vignette': return <div style={{ ...layer, background: 'radial-gradient(ellipse at 50% 45%, transparent 45%, #000b 100%)' }} />;
    case 'bands': return <div style={{ ...layer, background: `linear-gradient(115deg, transparent 0 58%, ${accent}1f 58% 67%, transparent 67% 71%, ${accent}38 71% 84%, transparent 84% 88%, ${accent}1f 88%)` }} />;
    case 'frame': return <div style={{ position: 'absolute', inset: '4cqh', border: `0.35cqh solid ${accent}`, outline: `0.12cqh solid ${accent}80`, outlineOffset: '-1.4cqh' }} />;
    case 'horizon': return <><div style={{ ...layer, top: '62%', background: `linear-gradient(180deg, ${accent}4d, transparent)` }} /><div style={{ position: 'absolute', left: 0, right: 0, top: '62%', height: '0.3cqh', background: accent, opacity: 0.7 }} /></>;
    default: return null;
  }
}

function BackgroundMedia({ id, dim }: { id: number; dim: number }) {
  const item = useMedia(id);
  if (!item || item.kind === 'audio') return null;
  const style: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' };
  return <>{item.kind === 'image' ? <img src={mediaUrl(id)} alt="" draggable={false} style={style} /> : <video src={mediaUrl(id)} autoPlay loop muted playsInline style={style} />}<div style={{ position: 'absolute', inset: 0, background: '#000', opacity: dim }} /></>;
}

/**
 * Draws one slide. Every size is relative to the stage (container units), so a thumbnail, the theme
 * preview and the output screen are the same picture at different sizes. Text too long for the theme's
 * size is reduced until it fits inside the safe margins.
 */
export const ScriptureStage = memo(function ScriptureStage({ slide, theme, scale = 1, sizes = SCRIPTURE_SIZES, lower }: { slide: LiveSlide | null; theme: Theme; scale?: number; sizes?: ScriptureSizes; lower?: LayerRect }) {
  const frame = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const [outer, inner] = [frame.current, body.current];
    if (!outer || !inner) return;
    const overflows = (fit: number): boolean => {
      inner.style.setProperty('--fit', String(fit));
      return inner.scrollHeight > outer.clientHeight + 1 || inner.scrollWidth > outer.clientWidth + 1;
    };
    const fit = (): void => {
      if (outer.clientHeight === 0 || !overflows(1)) return;
      let [low, high] = [MIN_FIT, 1];
      for (let i = 0; i < 7; i += 1) {
        const middle = (low + high) / 2;
        if (overflows(middle)) high = middle; else low = middle;
      }
      inner.style.setProperty('--fit', String(low));
    };
    fit();
    let current = true;
    void document.fonts.ready.then(() => { if (current) fit(); });
    const observer = new ResizeObserver(fit);
    observer.observe(outer);
    return () => { current = false; observer.disconnect(); };
  }, [slide, theme, scale, sizes, lower]);

  const { safeMargins: m } = theme;
  const size = theme.fontSize * (slide?.display.fontScale ?? 1) * scale * (lower ? LOWER_SIZE : 1);
  const area = lower ?? theme.area;
  // Over live video the theme's own background becomes a see-through box behind the words.
  const panel = lower ? { colour: theme.panelColour ?? theme.backgroundColour, opacity: theme.panelColour ? theme.panelOpacity : 0.82 } : theme.panelColour ? { colour: theme.panelColour, opacity: theme.panelOpacity } : null;
  const background: CSSProperties = lower ? {} : theme.backgroundColourEnd
    ? { background: `linear-gradient(180deg, ${theme.backgroundColour}, ${theme.backgroundColourEnd})` }
    : { background: theme.backgroundColour };
  const [bookName, chapterVerse] = splitReference(slide?.reference ?? '');
  const reference = slide?.display.showReference ? (
    <div style={{ fontWeight: 600, color: theme.accentColour, lineHeight: 1.3, margin: theme.referencePosition === 'above' ? '0 0 0.5em' : '0.5em 0 0' }}>
      <span data-testid="stage-book" style={{ fontSize: `${REFERENCE_SIZE * sizes.bookName}em` }}>{bookName}</span>
      <span data-testid="stage-numbers" style={{ fontSize: `${REFERENCE_SIZE * sizes.numbers}em` }}>{chapterVerse && ` ${chapterVerse}`} <span style={{ opacity: 0.75, fontWeight: 400, fontSize: '0.7em' }}>{slide.translation}</span></span>
    </div>
  ) : null;
  // Relative to the verse text, so the two sizes are independent. Raised numbers keep their tops level with the
  // letters until they are as tall as them; larger ones stand on the line and push the lines apart.
  const raised = theme.verseNumberStyle === 'superscript';
  const ratio = ((raised ? 0.52 : 1) * sizes.numbers) / sizes.text;
  const numberStyle: CSSProperties = raised
    ? { fontSize: `${ratio}em`, verticalAlign: `${Math.max(0, 0.6864 / ratio - 0.7)}em`, lineHeight: ratio < 1 ? 0 : 1.1, marginRight: '0.25em' }
    : { fontSize: `${ratio}em`, marginRight: '0.35em' };
  const numbered = slide && slide.display.showVerseNumbers && theme.verseNumberStyle !== 'hidden' && slide.verses.length > 1;

  return (
    <div style={{ containerType: 'size', position: 'relative', width: '100%', height: '100%', overflow: 'hidden', ...background }}>
      {!lower && theme.backgroundMediaId !== null && <BackgroundMedia id={theme.backgroundMediaId} dim={theme.backgroundDim} />}
      {!lower && <Design theme={theme} />}
      <div data-testid="scripture-area" style={{ position: 'absolute', left: `${area.x}%`, top: `${area.y}%`, width: `${area.width}%`, height: `${area.height}%`, ...(panel && slide ? { background: alpha(panel.colour, panel.opacity), borderRadius: lower && area.width >= 99 ? 0 : `${theme.panelRadius}cqh` } : {}) }}>
      <div ref={frame} style={{ position: 'absolute', top: `${m.top}%`, bottom: `${m.bottom}%`, left: `${m.left}%`, right: `${m.right}%`, display: 'flex', flexDirection: 'column', justifyContent: JUSTIFY[theme.verticalAlign] }}>
        {slide && (
          <div
            ref={body}
            data-testid="stage-text"
            style={{
              fontFamily: FAMILIES[theme.fontFamily], fontWeight: theme.fontWeight, fontSize: `calc(${size}cqh * var(--fit, 1))`, lineHeight: theme.lineHeight,
              color: theme.textColour, textAlign: theme.textAlign, textWrap: 'pretty', overflowWrap: 'break-word', flexShrink: 0, textShadow: SHADOWS[theme.textShadow], textTransform: theme.textCase === 'upper' ? 'uppercase' : 'none',
              ...(theme.decoration === 'bar' ? { borderLeft: `0.9cqh solid ${theme.accentColour}`, paddingLeft: '3.2cqw' } : {}),
            }}
          >
            {theme.referencePosition === 'above' && reference}
            <div data-testid="stage-verses" style={{ fontSize: `${sizes.text}em` }}>
              {slide.verses.map((v) => (
                <span key={`${v.chapter}:${v.verse}`}>
                  {numbered && (
                    <span data-testid="stage-verse-number" style={{ color: theme.accentColour, fontWeight: 600, ...numberStyle }}>{v.verse}</span>
                  )}
                  {v.text}{' '}
                </span>
              ))}
            </div>
            {theme.decoration === 'rule' && theme.referencePosition === 'below' && reference && (
              <div style={{ width: '14cqh', height: '0.28cqh', background: theme.accentColour, margin: theme.textAlign === 'center' ? '0.55em auto 0' : theme.textAlign === 'right' ? '0.55em 0 0 auto' : '0.55em 0 0' }} />
            )}
            {theme.referencePosition === 'below' && reference}
          </div>
        )}
      </div>
      </div>
    </div>
  );
});

/** "1 Corinthians 13:4-7" is the book "1 Corinthians" and the numbers "13:4-7". */
export function splitReference(reference: string): [string, string] {
  const m = /^(.*\S)\s+(\d[\d:,\s-]*)$/.exec(reference);
  return m ? [m[1]!, m[2]!] : [reference, ''];
}

/** A 16:9 thumbnail that is only drawn once it has been scrolled into view. */
export function StageThumbnail({ slide, theme, scale = 1, sizes }: { slide: LiveSlide | null; theme: Theme; scale?: number; sizes?: ScriptureSizes }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || visible) return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setVisible(true); }, { rootMargin: '200px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible]);
  return <div ref={ref} className="aspect-video w-full overflow-hidden" style={{ background: theme.backgroundColour }}>{visible && <ScriptureStage slide={slide} theme={theme} scale={scale} {...(sizes ? { sizes } : {})} />}</div>;
}
