import type { BibleReveal as Config, LiveSlide, Theme } from '@studio/shared';
import { useEffect, useRef, useState } from 'react';
import type { Book } from '../../bibleBook/book';
import { ScriptureStage } from '../ScriptureStage';

/** The scripture slides in once the cover is part-way open. */
const TEXT_AT = 2.3;
const CLOSING_RATE = 1.15;

const isBefore = (a: LiveSlide, b: LiveSlide): boolean => {
  const [x, y] = [a.verses[0], b.verses[0]];
  return x !== undefined && y !== undefined && x.chapter * 1000 + x.verse < y.chapter * 1000 + y.verse;
};

/**
 * A Bible that rises at the bottom left, opens beside the scripture, and closes when the scripture goes.
 * It follows the slide: with one it opens, without one it closes, and another verse only turns a page.
 * Nothing is drawn while it is out of sight.
 */
export function BibleReveal({ slide, theme, scale, config, since, monitor = false }: { slide: LiveSlide | null; theme: Theme; scale: number; config: Config; since: number | null; /** The operator's small picture, which can be drawn less often. */ monitor?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(slide);
  const [worded, setWorded] = useState(false);
  // The words stay while the panel slides away.
  if (slide && slide !== shown) setShown(slide);
  const wanted = useRef({ open: false, config, since, monitor, theme });
  wanted.current = { open: slide !== null, config, since, monitor, theme };
  const control = useRef<{ wake(): void; look(): void; turn(step: 1 | -1): void } | null>(null);
  const light = config.quality === 'light';

  useEffect(() => {
    const element = host.current!;
    // Made here, because a canvas whose 3D picture has been given back cannot be used again.
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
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
      if (!book) { if (failed) setWorded(open); return; }
      const least = 1000 / (light ? 30 : 60) - 4;
      if (now - last < (small ? 1000 / 20 - 4 : least)) { request = requestAnimationFrame(frame); return; }
      // Real time, so a slow computer drops pictures but still opens and closes when the others do.
      const step = Math.min(1, last ? (now - last) / 1000 : 0) * c.speed;
      last = now;
      book.time = open ? Math.min(top, book.time + step) : Math.max(0, book.time - step * CLOSING_RATE);
      book.advance(step);
      setWorded(open && book.time > TEXT_AT);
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
      if (book.size !== c.size) { book.size = c.size; size(); }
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
      made.size = c.size;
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

  // The panel stands beside the open book and is as tall as it.
  const x = 6.5 + 27.2 * config.size;
  const height = 30.3 * config.size;
  const area = useRef({ x, y: 93 - height, width: 95 - x, height });
  if (area.current.x !== x) area.current = { x, y: 93 - height, width: 95 - x, height };
  return (
    <div data-testid="bible-reveal" data-open={worded} style={{ position: 'absolute', inset: 0 }}>
      <div style={{ position: 'absolute', inset: 0, clipPath: worded ? 'inset(0 0 0 0)' : `inset(0 ${100 - x}% 0 0)`, transition: worded ? 'clip-path 900ms cubic-bezier(0.2, 0.7, 0.2, 1)' : 'clip-path 550ms cubic-bezier(0.6, 0, 0.8, 0.3)' }}>
        {shown && <ScriptureStage slide={shown} theme={theme} scale={scale} lower={area.current} fadeText />}
      </div>
      <div ref={host} style={{ position: 'absolute', left: 0, top: 0, width: '62%', height: '100%' }} />
    </div>
  );
}
