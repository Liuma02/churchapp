import {
  EMPTY_LIBRARY, WHOLE_PICTURE, cameraBox, initialProductionState, mediaInScene, positionAt, programFrame,
  type Activity, type EngineEvent, type FollowOrder, type ProductionCommand, type ProductionLibrary, type ProductionState, type ProgramFrame, type Transport,
} from '@studio/shared';
import { EventEmitter } from 'node:events';

type SceneCommand = Exclude<ProductionCommand, { type: 'START_RECORDING' | 'STOP_RECORDING' | 'START_VIRTUAL_CAMERA' | 'STOP_VIRTUAL_CAMERA' | 'WATCH_AUDIO' | 'PREPARE_FOLLOWING' }>;

/** What is on air. It lives in the main process, so no window can lose it. */
export class ProductionController extends EventEmitter<{ state: [ProductionState]; library: [ProductionLibrary] }> {
  library: ProductionLibrary = EMPTY_LIBRARY;
  state: ProductionState = initialProductionState();
  constructor(private readonly now: () => number = Date.now) { super(); }

  frame(): ProgramFrame { return programFrame(this.library, this.state); }

  setLibrary(library: ProductionLibrary): void {
    this.library = library;
    const scene = (id: number | null): number | null => (library.scenes.some((s) => s.id === id) ? id : null);
    const lost = this.state.program !== null && scene(this.state.program) === null;
    this.update({
      preview: scene(this.state.preview), program: scene(this.state.program),
      ...(lost ? { take: this.nextTake('cut', 0) } : {}),
      liveGraphics: this.state.liveGraphics.filter((g) => library.graphics.some((x) => x.id === g.id)),
      transports: this.transportsFor(scene(this.state.program)),
      cameraViews: Object.fromEntries(Object.entries(this.state.cameraViews).filter(([id]) => library.cameras.some((c) => c.id === Number(id)))),
      following: library.cameras.some((c) => c.id === this.state.following?.cameraId) ? this.state.following : null,
    });
    this.emit('library', library);
  }

  handle(command: SceneCommand): void {
    switch (command.type) {
      case 'SET_PREVIEW':
        if (command.sceneId === null || this.library.scenes.some((s) => s.id === command.sceneId)) this.update({ preview: command.sceneId });
        break;
      case 'TAKE': {
        const { preview, program } = this.state;
        if (preview === null || preview === program) break;
        this.update({ program: preview, preview: program, take: this.nextTake(command.kind, command.durationMs), transports: this.transportsFor(preview) });
        break;
      }
      case 'CLEAR_PROGRAM':
        if (this.state.program === null) break;
        this.update({ program: null, preview: this.state.preview ?? this.state.program, take: this.nextTake(command.durationMs ? 'fade' : 'cut', command.durationMs), transports: {} });
        break;
      case 'SET_GRAPHIC': {
        const others = this.state.liveGraphics.filter((g) => g.id !== command.graphicId);
        if (!command.live) this.update({ liveGraphics: others });
        else if (this.library.graphics.some((g) => g.id === command.graphicId)) this.update({ liveGraphics: [...others.slice(-7), { id: command.graphicId, since: this.now() }] });
        break;
      }
      case 'SET_SCRIPTURE_STYLE': this.update({ scriptureStyle: command.style }); break;
      case 'SET_CAMERA_VIEW':
        if (this.library.cameras.some((c) => c.id === command.cameraId)) this.update({ cameraViews: { ...this.state.cameraViews, [command.cameraId]: command.view }, ...(this.state.following?.cameraId === command.cameraId ? { following: null } : {}) });
        break;
      case 'FOLLOW': {
        const { type: _, ...who } = command;
        if (this.library.cameras.some((c) => c.id === command.cameraId)) this.update({ following: { ...who, seq: ++this.follows, status: 'finding' } });
        break;
      }
      case 'FOLLOW_ZOOM': if (this.state.following) this.update({ following: { ...this.state.following, zoom: command.zoom } }); break;
      case 'STOP_FOLLOWING': this.update({ following: null }); break;
      case 'MEDIA': {
        const current = this.state.transports[command.mediaId];
        if (!current) break;
        const item = this.library.media.find((m) => m.id === command.mediaId);
        const at = this.now();
        const positionMs = command.action === 'restart' ? 0 : positionAt(current, at, item?.durationMs ?? null, this.loops(command.mediaId));
        this.update({ transports: { ...this.state.transports, [command.mediaId]: { playing: command.action !== 'pause', positionMs, at } } });
      }
    }
  }

  setRecording(recording: Activity, recordedBytes = this.state.recordedBytes): void { this.update({ recording, recordedBytes }); }
  setVirtualCamera(virtualCamera: Activity): void { this.update({ virtualCamera }); }

  private follows = 0;
  followOrder(): FollowOrder | null {
    const { following } = this.state;
    const camera = this.library.cameras.find((c) => c.id === following?.cameraId);
    if (!following || !camera || following.status === 'error') return null;
    const { seq, x, y, zoom } = following;
    return { seq, camera, x, y, zoom, view: this.state.cameraViews[camera.id] ?? WHOLE_PICTURE, box: cameraBox(this.library, this.state, camera.id) };
  }
  /** Reports about someone who is no longer followed arrive late and are ignored. */
  onFollow(event: Extract<EngineEvent, { type: 'follow-view' | 'follow-status' }>): void {
    const { following, cameraViews } = this.state;
    if (following?.seq !== event.seq) return;
    if (event.type === 'follow-view') this.update({ cameraViews: { ...cameraViews, [following.cameraId]: event.view } });
    else this.update({ following: { ...following, status: event.status, ...(event.message ? { message: event.message } : {}) } });
  }

  private loops(mediaId: number): boolean {
    return this.library.scenes.find((s) => s.id === this.state.program)?.layers.some((l) => l.kind === 'media' && l.mediaId === mediaId && l.loop) ?? false;
  }
  private nextTake(kind: 'cut' | 'fade', durationMs: number): ProductionState['take'] { return { seq: this.state.take.seq + 1, kind, durationMs: kind === 'cut' ? 0 : durationMs }; }

  /** Media shared by both scenes plays on through the change; anything new starts from its beginning. */
  private transportsFor(program: number | null): Record<number, Transport> {
    const ids = mediaInScene(this.library.scenes.find((s) => s.id === program));
    return Object.fromEntries(ids.map((id) => [id, this.state.transports[id] ?? { playing: true, positionMs: 0, at: this.now() }]));
  }
  private update(patch: Partial<ProductionState>): void {
    this.state = { ...this.state, ...patch };
    this.emit('state', this.state);
  }
}
