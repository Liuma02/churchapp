import { bibleSizeOnBanner, type BibleReveal as Config, type LiveSlide, type ScriptureSizes } from '@studio/shared';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { paintBand, themeFrom, themes } from '../../bibleBook/band';
import type { Book } from '../../bibleBook/book';
import { RevealWords } from './RevealWords';

/** The scripture appears once the cover is part-way open. */
const TEXT_AT = 2.3;
const CLOSING_RATE = 1.15;
/** While closing, the banner stays until the book has nearly shut. */
const BAND_UNTIL = 1;

const isBefore = (a: LiveSlide, b: LiveSlide): boolean => {
  const [x, y] = [a.verses[0], b.verses[0]];
  return x !== undefined && y !== undefined && x.chapter * 1000 + x.verse < y.chapter * 1000 + y.verse;
};

/**
 * A Bible that rises onto a banner at the bottom, opens beside the scripture, and closes when the scripture goes.
 * It follows the slide: with one it opens, without one it closes, and another verse only turns a page.
 * Nothing is drawn while it is out of sight.
 */
export function BibleReveal({ slide, scale, sizes, config, since, monitor = false }: { slide: LiveSlide | null; scale: number; sizes: ScriptureSizes; config: Config; since: number | null; /** The operator's small picture, which can be drawn less often. */ monitor?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const cloth = useRef<HTMLCanvasElement>(null);
  const [worded, setWorded] = useState(false);
  const [banded, setBanded] = useState(false);
  const wanted = useRef({ open: false, config, since, monitor });
  wanted.current = { open: slide !== null, config, since, monitor };
  const control = useRef<{ wake(): void; look(): void; turn(step: 1 | -1): void } | null>(null);
  const light = config.quality === 'light';

  useEffect(() => {
    const element = host.current!;
    // Made here, because a canvas whose 3D picture has been given back cannot be used again.
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
    canvas.dataset.testid = 'reveal-book';
    element.append(canvas);
    let book: Book | null = null;
    let top = 0;
    let ended = false;
    let request = 0;
    let last = 0;
    let looks = '';
    let failed = false;

    const frame = (now: number): void => {
      request = 0;
      if (ended) return;
      const { open, config: c, monitor: small } = wanted.current;
      if (!book) { if (failed) { setWorded(open); setBanded(open); } return; }
      const least = 1000 / (light ? 30 : 60) - 4;
      if (now - last < (small ? 1000 / 20 - 4 : least)) { request = requestAnimationFrame(frame); return; }
      // Real time, so a slow computer drops pictures but still opens and closes when the others do.
      const step = Math.min(1, last ? (now - last) / 1000 : 0) * c.speed;
      last = now;
      book.time = open ? Math.min(top, book.time + step) : Math.max(0, book.time - step * CLOSING_RATE);
      book.advance(step);
      setWorded(open && book.time > TEXT_AT);
      setBanded(open || book.time > BAND_UNTIL);
      canvas.dataset.time = book.time.toFixed(2);
      canvas.style.visibility = book.time > 0 ? 'visible' : 'hidden';
      if (book.time > 0) book.render();
      const still = open ? light && book.time === top && !book.turning : book.time === 0;
      if (still) last = 0;
      else request = requestAnimationFrame(frame);
    };
    const wake = (): void => { if (!request) request = requestAnimationFrame(frame); };
    const look = (): void => {
      if (!book) return;
      const { config: c } = wanted.current;
      const next = c.coverColour + c.goldColour;
      if (next !== looks) { book.setCover(c.coverColour, c.goldColour); looks = next; }
      book.glow = c.glow;
      if (book.size !== bibleSizeOnBanner(c) || book.band !== c.bannerHeight) { book.size = bibleSizeOnBanner(c); book.band = c.bannerHeight; size(); }
      wake();
    };
    const size = (): void => {
      if (!book || !element.clientWidth) return;
      book.resize(element.clientWidth, element.clientHeight, light || wanted.current.monitor ? 1 : Math.min(2, window.devicePixelRatio));
      wake();
    };
    const observer = new ResizeObserver(size);

    void (async () => {
      const [{ Book: Made, TOP }, { default: psalms }] = await Promise.all([import('../../bibleBook/book'), import('../../bibleBook/psalms.json'), document.fonts.load('600 20px "EB Garamond"'), document.fonts.load('500 20px "EB Garamond"')]);
      if (ended) return;
      top = TOP;
      const made = new Made(canvas, psalms, !light);
      const { config: c, open, since: from } = wanted.current;
      made.size = bibleSizeOnBanner(c);
      made.band = c.bannerHeight;
      book = made;
      size();
      look();
      // Drawn once unseen, so that nothing has to be prepared when the scripture goes live.
      canvas.style.visibility = 'hidden';
      made.time = TOP;
      made.render();
      // A picture that starts late, such as a recording, joins where the others are.
      made.time = open && from !== null ? Math.min(TOP, Math.max(0, (Date.now() - from) / 1000) * c.speed) : 0;
      observer.observe(element);
      wake();
    })().catch((error: unknown) => {
      // Without 3D graphics the scripture is still shown.
      console.warn('[bible] the book cannot be drawn', error);
      book = null;
      failed = true;
      wake();
    });
    control.current = { wake, look, turn: (step) => { book?.turn(step); wake(); } };
    return () => {
      ended = true;
      control.current = null;
      cancelAnimationFrame(request);
      observer.disconnect();
      book?.dispose();
      canvas.remove();
    };
  }, [light]);

  useEffect(() => control.current?.wake(), [slide]);
  useEffect(() => control.current?.look(), [config]);
  const before = useRef(slide);
  useEffect(() => {
    const old = before.current;
    before.current = slide;
    if (old && slide && (old.id !== slide.id || old.reference !== slide.reference)) control.current?.turn(isBefore(slide, old) && old.reference !== slide.reference ? -1 : 1);
  }, [slide]);

  const { banner, bannerHeight } = config;
  useEffect(() => { if (cloth.current) paintBand(cloth.current, themes[banner] ?? themeFrom(banner), bannerHeight); }, [banner, bannerHeight]);

  return (
    <div data-testid="bible-reveal" data-open={worded} style={{ position: 'absolute', inset: 0, containerType: 'size', overflow: 'hidden' }}>
      <div className="reveal-band" data-testid="reveal-band" data-on={banded} style={{ position: 'absolute', inset: 'auto 0 0', height: `${bannerHeight * 100}%`, '--strength': config.bannerStrength } as CSSProperties}>
        <canvas ref={cloth} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      </div>
      <div ref={host} style={{ position: 'absolute', left: 0, top: 0, width: '62%', height: '100%' }} />
      <RevealWords slide={slide} on={worded} scale={scale} sizes={sizes} config={config} />
    </div>
  );
}
