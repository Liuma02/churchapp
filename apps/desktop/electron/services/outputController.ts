import { CHANNELS, bibleClosesAt, type OutputCommand, type OutputFrame, type OutputState, type Settings } from '@studio/shared';
import { screen, type Display, type WebContents } from 'electron';
import { EventEmitter } from 'node:events';
import { createOutputWindow, type OutputWindow } from '../windows/outputWindow';
import type { ProductionController } from './production';
import type { ThemeStore } from './themes';

const MAX_RECOVERIES = 3;
const RECOVERY_WINDOW_MS = 60_000;

/**
 * Owns what is on the output. The state lives here, in the main process, so the output window can
 * crash, be closed or change display and be rebuilt showing exactly the same slide.
 */
export class OutputController extends EventEmitter<{ state: [OutputState] }> {
  private window: OutputWindow | null = null;
  private state: OutputState = { window: 'closed', live: false, bibleSince: null, deck: null, index: 0, displayLabel: null, mode: 'fullscreen' };
  private recoveries: number[] = [];
  private disposed = false;
  private bible: { since: number; changedAt: number; slide: string; timer: ReturnType<typeof setTimeout> | null } | null = null;

  constructor(private readonly themes: ThemeStore, private readonly settings: () => Settings, private readonly production: ProductionController) {
    super();
    screen.on('display-removed', () => this.reposition());
    screen.on('display-added', () => this.reposition());
    screen.on('display-metrics-changed', (_event, _display, changed) => { if (changed.some((c) => c !== 'workArea')) this.reposition(); });
  }

  getState(): OutputState { return this.state; }

  handle(command: OutputCommand): OutputState {
    const { deck, index } = this.state;
    switch (command.type) {
      case 'PROJECT_SCRIPTURE':
        this.update({ deck: command.deck, index: Math.min(command.index, command.deck.slides.length - 1), live: true });
        this.open();
        break;
      case 'CLEAR_OUTPUT': this.update({ live: false }); break;
      // Stepping while clear moves and shows again, which is what an operator reaching for "next" expects.
      case 'NEXT_SLIDE': if (deck) this.update({ index: Math.min(index + 1, deck.slides.length - 1), live: true }); break;
      case 'PREVIOUS_SLIDE': if (deck) this.update({ index: Math.max(index - 1, 0), live: true }); break;
      case 'UPDATE_PRESENTATION': {
        if (deck?.source.kind !== 'presentation' || deck.source.presentationId !== command.presentationId) break;
        if (command.slides.length === 0) { this.update({ deck: null, index: 0, live: false }); break; }
        const current = deck.slides[index]?.id;
        const found = command.slides.findIndex((s) => s.id === current);
        // If the slide on screen was removed, clear it rather than put its neighbour on screen unasked.
        this.update({
          deck: { source: { ...deck.source, name: command.name }, slides: command.slides },
          index: found >= 0 ? found : Math.min(index, command.slides.length - 1),
          live: found >= 0 && this.state.live,
        });
      }
    }
    return this.state;
  }

  open(): OutputState {
    if (this.window || this.disposed) return this.state;
    const { display, mode } = this.placement();
    const window = createOutputWindow(display, mode, {
      onClosed: () => this.handleGone(window, false),
      onCrashed: () => this.handleGone(window, true),
      onKey: (command) => this.handle(command),
      onEscape: () => this.close(),
    });
    this.window = window;
    this.update({ window: 'opening', mode, displayLabel: display.label || `Display ${display.id}` });
    return this.state;
  }

  close(): OutputState {
    const window = this.window;
    this.window = null;
    window?.destroy();
    this.update({ window: 'closed', live: false });
    return this.state;
  }

  dispose(): void { this.disposed = true; this.endBible(); this.window?.destroy(); this.window = null; }

  /** OUTPUT_READY: the output page has drawn once and can receive frames. */
  ready(sender: WebContents): void {
    if (this.window?.webContents !== sender) return;
    this.update({ window: 'ready' });
  }

  get webContents(): WebContents | null { return this.window?.webContents ?? null; }
  isOutput(sender: WebContents): boolean { return this.window?.webContents === sender; }

  /** Applies changed output settings or a changed display arrangement. */
  reposition(): void {
    if (!this.window) return;
    const { display, mode } = this.placement();
    this.window.moveTo(display, mode);
    this.update({ mode, displayLabel: display.label || `Display ${display.id}` });
  }

  /** Whether the output has a screen of its own, away from the operator's. */
  get hasOwnDisplay(): boolean { return this.placement().display.id !== screen.getPrimaryDisplay().id; }

  /** Sends the current frame again, for example after a theme was edited or the scene changed. */
  refresh(): void {
    const { bibleSince } = this.state;
    if (this.followBible().bibleSince === bibleSince) this.sendFrame();
    else this.update({});
  }

  /**
   * The Bible opens when scripture goes live over a scene, and closes by itself. Closing clears the scripture,
   * so the operator sees that it has gone and can show it again. A new verse keeps the Bible open and starts
   * the wait afresh.
   */
  private followBible(state = this.state): OutputState {
    const { scriptureStyle, program } = this.production.state;
    const slide = state.live && program !== null && scriptureStyle === 'bible' ? state.deck?.slides[state.index] : undefined;
    if (!slide) this.endBible();
    else {
      const now = Date.now();
      const shown = JSON.stringify([slide.reference, slide.verses]);
      if (!this.bible) this.bible = { since: now, changedAt: now, slide: shown, timer: null };
      else if (this.bible.slide !== shown) this.bible = { ...this.bible, changedAt: now, slide: shown };
      const { since, changedAt, timer } = this.bible;
      if (timer) clearTimeout(timer);
      const closesAt = bibleClosesAt(this.settings().bibleReveal, since, changedAt);
      this.bible.timer = closesAt === null ? null : setTimeout(() => this.update({ live: false }), Math.max(0, closesAt - now));
    }
    return (this.state = { ...state, bibleSince: this.bible?.since ?? null });
  }
  private endBible(): void {
    if (this.bible?.timer) clearTimeout(this.bible.timer);
    this.bible = null;
  }

  /** The chosen display, else an external one. With one screen a window is used, so the controls stay reachable. */
  private placement(): { display: Display; mode: 'fullscreen' | 'windowed' } {
    const { outputDisplayId, outputMode } = this.settings();
    const displays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    const display = displays.find((d) => d.id === outputDisplayId) ?? displays.find((d) => d.id !== primary.id) ?? primary;
    const chosen = display.id === outputDisplayId;
    return { display, mode: display.id === primary.id && !chosen ? 'windowed' : outputMode };
  }

  private handleGone(window: OutputWindow, crashed: boolean): void {
    if (this.window !== window) return;
    this.window = null;
    if (crashed) window.destroy();
    const now = Date.now();
    this.recoveries = this.recoveries.filter((t) => now - t < RECOVERY_WINDOW_MS);
    if (crashed && !this.disposed && this.recoveries.length < MAX_RECOVERIES) {
      this.recoveries.push(now);
      console.error('[output] the output window crashed and is being rebuilt');
      this.open();
      return;
    }
    this.update({ window: 'closed', live: false });
  }

  private update(patch: Partial<OutputState>): void {
    this.followBible({ ...this.state, ...patch });
    this.sendFrame();
    this.emit('state', this.state);
  }

  private sendFrame(): void {
    if (this.state.window === 'ready') this.window?.webContents.send(CHANNELS.outputFrame, this.frame());
  }

  /** The complete picture: scripture, the scene behind it and graphics. */
  frame(): OutputFrame {
    const slide = this.state.live ? (this.state.deck?.slides[this.state.index] ?? null) : null;
    const shown = this.state.deck?.slides[this.state.index];
    const { defaultThemeId, scriptureScale, scriptureSizes, lowerArea, bibleReveal } = this.settings();
    const theme = this.themes.resolve(shown?.themeId, defaultThemeId);
    const program = this.production.frame();
    const background = theme.backgroundMediaId === null ? undefined : this.production.library.media.find((m) => m.id === theme.backgroundMediaId);
    return { slide, theme, scale: scriptureScale, sizes: scriptureSizes, lowerArea, bible: bibleReveal, bibleSince: this.state.bibleSince, program: background && !program.media.includes(background) ? { ...program, media: [...program.media, background] } : program };
  }
}
