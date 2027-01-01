import { BIBLE_REVEAL, bibleSizeOnBanner, type BibleReveal, type LiveSlide, type ScriptureSizes } from '@studio/shared';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { splitReference } from '../ScriptureStage';

interface Lettering { reference: string; referenceWeight: number; referenceSize: number; text: string; textWeight: number }
const GARAMOND = "'EB Garamond'";
const LETTERING: Record<BibleReveal['font'], Lettering> = {
  Garamond: { reference: GARAMOND, referenceWeight: 600, referenceSize: 2.7, text: GARAMOND, textWeight: 500 },
  'Cinzel and Cormorant': { reference: 'Cinzel', referenceWeight: 600, referenceSize: 2.35, text: "'Cormorant Garamond'", textWeight: 600 },
  'Great Vibes and Garamond': { reference: "'Great Vibes'", referenceWeight: 400, referenceSize: 3.3, text: GARAMOND, textWeight: 500 },
  'Playfair Display': { reference: "'Playfair Display'", referenceWeight: 600, referenceSize: 2.45, text: "'Playfair Display'", textWeight: 500 },
  Baskerville: { reference: "'Libre Baskerville'", referenceWeight: 700, referenceSize: 2.2, text: "'Libre Baskerville'", textWeight: 400 },
  Lora: { reference: 'Lora', referenceWeight: 600, referenceSize: 2.4, text: 'Lora', textWeight: 500 },
  'Source Serif': { reference: "'Source Serif 4 Variable'", referenceWeight: 650, referenceSize: 2.4, text: "'Source Serif 4 Variable'", textWeight: 480 },
  Montserrat: { reference: 'Montserrat', referenceWeight: 600, referenceSize: 2.2, text: 'Montserrat', textWeight: 500 },
};
/** Sizes are percentages of the picture's width. */
const TEXT_SIZE = 2.9;
const SMALL_SIZE = 1.35;
const LEAVE_MS = 280;

/** The scripture on the banner, in the animation's own lettering. The words come in one after another. */
export function RevealWords({ slide, on, scale, sizes, config }: { slide: LiveSlide | null; on: boolean; scale: number; sizes: ScriptureSizes; config: BibleReveal }) {
  const [shown, setShown] = useState(slide);
  const [leaving, setLeaving] = useState(false);
  const visible = useRef(on);
  visible.current = on;
  const same = !!slide && !!shown && slide.id === shown.id && slide.reference === shown.reference;
  useEffect(() => {
    if (!slide) return; // the words stay while the panel fades
    if (same || !visible.current) { setShown(slide); setLeaving(false); return; }
    setLeaving(true);
    const timer = setTimeout(() => { setShown(slide); setLeaving(false); }, LEAVE_MS);
    return () => clearTimeout(timer);
  }, [slide, same]);

  const font = LETTERING[config.font];
  const factor = (shown?.display.fontScale ?? 1) * scale;
  const panel = useRef<HTMLElement>(null);
  const block = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const [outer, inner] = [panel.current, block.current];
    if (!outer || !inner) return;
    // The verse gives way first, down to a readable size. Only then does everything shrink together.
    const fit = (): void => {
      const height = outer.parentElement!.clientHeight;
      if (!height) return;
      const limit = height * config.bannerHeight * 0.65 * Math.min(1.2, Math.max(1, factor * Math.max(sizes.bookName, sizes.text, sizes.numbers)));
      const over = (text: number, all: number): boolean => {
        inner.style.setProperty('--text-fit', String(text));
        inner.style.setProperty('--all-fit', String(all));
        return inner.offsetHeight > limit || inner.scrollWidth > inner.clientWidth + 1;
      };
      let text = 1;
      let all = 1;
      while (over(text, all) && all > 0.2) { if (text > 0.45) text -= 0.035; else all -= 0.035; }
    };
    fit();
    let current = true;
    void Promise.all([document.fonts.load(`${font.referenceWeight} 20px ${font.reference}`), document.fonts.load(`${font.textWeight} 20px ${font.text}`)]).then(() => { if (current) fit(); });
    const observer = new ResizeObserver(fit);
    observer.observe(outer);
    return () => { current = false; observer.disconnect(); };
  }, [shown, font, factor, sizes, config.size, config.bannerHeight]);

  const words = useMemo((): ReactNode[] => {
    if (!shown) return [];
    const numbered = shown.display.showVerseNumbers && shown.verses.length > 1;
    const all = shown.verses.flatMap((v) => v.text.split(' ').filter(Boolean).map((text, i) => ({ text, number: numbered && i === 0 ? v.verse : null })));
    return all.map(({ text, number }, i) => (
      <span key={i} className="reveal-word" style={{ animationDelay: `${Math.min(900, i * 22)}ms` }}>
        {i === 0 && '\u201c'}{number !== null && <sup data-testid="stage-verse-number" style={{ fontSize: 'var(--number-size)', color: 'var(--reference-colour)', verticalAlign: '0.4em', lineHeight: 0, marginRight: '0.12em' }}>{number}</sup>}{text}{i < all.length - 1 ? ' ' : '\u201d'}
      </span>
    ));
  }, [shown]);

  if (!shown) return null;
  const size = (cqw: number, ...fits: string[]): string => `calc(${cqw * factor}cqw * var(--all-fit, 1)${fits.map((f) => ` * var(${f}, 1)`).join('')})`;
  const [bookName, chapterVerse] = splitReference(shown.reference);
  // On a low banner the reference is smaller too, which leaves the verse more room.
  const small = Math.min(1, config.bannerHeight / BIBLE_REVEAL.bannerHeight);
  const fallback = ', Georgia, serif';
  return (
    <section ref={panel} className="reveal-panel" data-on={on}
      style={{ position: 'absolute', left: `${7.6 + 27.2 * bibleSizeOnBanner(config)}%`, right: '7.6%', bottom: 0, height: `${config.bannerHeight * 100}%`, display: 'flex', flexDirection: 'column', justifyContent: 'center', '--reference-colour': config.referenceColour, '--number-size': size(TEXT_SIZE * 0.52 * sizes.numbers, '--text-fit') } as CSSProperties}>
      <div ref={block} className="reveal-words" data-testid="stage-text" data-leaving={leaving} key={shown.id + shown.reference}>
        {shown.display.showReference && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '1cqw', margin: '0 0 0.75cqw', fontFamily: font.reference + fallback, fontWeight: font.referenceWeight, lineHeight: 1.1, color: config.referenceColour }}>
            <div>
              <span data-testid="stage-book" style={{ fontSize: size(font.referenceSize * small * sizes.bookName) }}>{bookName}</span>
              <span data-testid="stage-numbers" style={{ fontSize: size(font.referenceSize * small * sizes.numbers) }}>{chapterVerse && ` ${chapterVerse}`}</span>
            </div>
            <span style={{ fontFamily: GARAMOND + fallback, fontWeight: 500, fontSize: size(SMALL_SIZE * small * sizes.numbers), color: config.textColour, opacity: 0.88, paddingTop: '0.7cqw' }}>{shown.translation}</span>
            <div className="reveal-line" style={{ flex: 1, height: '0.1cqw', marginTop: '0.5cqw', background: `linear-gradient(90deg, ${config.referenceColour}, transparent)` }} />
          </div>
        )}
        <p data-testid="stage-verses" style={{ margin: 0, fontFamily: font.text + fallback, fontWeight: font.textWeight, fontSize: size(TEXT_SIZE * sizes.text, '--text-fit'), lineHeight: 1.24, color: config.textColour, textWrap: 'pretty' }}>{words}</p>
      </div>
    </section>
  );
}
