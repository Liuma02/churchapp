import type { OutputFrame, ProgramFrame, Scene } from '@studio/shared';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { ScriptureStage } from '../ScriptureStage';
import { BibleReveal } from './BibleReveal';
import { GraphicView } from './GraphicView';
import { MediaContext } from './MediaContext';
import { SceneView } from './SceneView';

/** A new scene waits this long for its cameras and files before it is shown regardless. */
const READY_LIMIT_MS = 1500;
const LEAVE_MS = 450;

interface Staged { key: number; scene: Scene; ready: boolean }
interface Entry { key: number; seq: number; scene: Scene | null; kind: 'cut' | 'fade'; durationMs: number; shown: boolean }
interface Layout { stack: Entry[]; staged: Staged | null }
let nextKey = 1;

/** Works out what to draw. A prepared scene keeps its key when it is taken, so its pictures carry straight on. */
function arrange({ stack, staged }: Layout, { take, scene, next }: ProgramFrame): Layout {
  const top = stack.at(-1);
  let spare = staged;
  let entries = stack;
  if (top?.seq !== take.seq) {
    const prepared = scene && staged?.scene.id === scene.id ? staged : null;
    entries = [...stack.slice(-1), { ...take, scene, key: prepared?.key ?? nextKey++, shown: !top || !scene || (prepared?.ready ?? false) }];
    if (prepared) spare = null;
  } else if (top.scene !== scene) entries = [...stack.slice(0, -1), { ...top, scene }];
  if (!next) spare = null;
  else if (spare?.scene.id !== next.id) spare = { key: nextKey++, scene: next, ready: false };
  else if (spare.scene !== next) spare = { ...spare, scene: next };
  return entries === stack && spare === staged ? { stack, staged } : { stack: entries, staged: spare };
}

/** The scene on air. The old scene stays until the new one has a picture, so a change never flashes black. */
function Scenes({ program, labels }: { program: ProgramFrame; labels: boolean }) {
  const [{ stack, staged }, setLayout] = useState<Layout>({ stack: [], staged: null });
  useLayoutEffect(() => setLayout((now) => arrange(now, program)), [program]);
  const ready = useCallback((key: number) => setLayout((now) => ({
    stack: now.stack.some((e) => e.key === key && !e.shown) ? now.stack.map((e) => (e.key === key ? { ...e, shown: true } : e)) : now.stack,
    staged: now.staged?.key === key && !now.staged.ready ? { ...now.staged, ready: true } : now.staged,
  })), []);
  const top = stack.at(-1);
  useEffect(() => {
    if (!top || top.shown) return;
    const timer = setTimeout(() => ready(top.key), READY_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [top, ready]);
  useEffect(() => {
    if (!top?.shown || stack.length < 2) return;
    const timer = setTimeout(() => setLayout((now) => ({ ...now, stack: now.stack.slice(-1) })), top.kind === 'fade' ? top.durationMs + 60 : 0);
    return () => clearTimeout(timer);
  }, [top?.shown, top?.seq, stack.length]);
  const drawn = [...stack.map((entry, i) => {
    // Clearing fades the old scene away; anything else fades the new one in over it.
    const clearing = i === 0 && stack.length > 1 && top?.scene === null;
    const fade = clearing ? (top!.kind === 'fade' ? top!.durationMs : 0) : entry.kind === 'fade' ? entry.durationMs : 0;
    return { key: entry.key, scene: entry.scene, visible: entry.shown && !clearing, fade, live: true };
  }), ...(staged ? [{ key: staged.key, scene: staged.scene, visible: false, fade: 0, live: false }] : [])];
  return drawn.map(({ key, scene, visible, fade, live }) => scene && (
    <div key={key} data-testid={live ? 'scene' : 'staged-scene'} data-scene={scene.name} data-shown={visible} style={{ position: 'absolute', inset: 0, opacity: visible ? 1 : 0, transition: fade ? `opacity ${fade}ms linear` : 'none' }}>
      <SceneView scene={scene} cameras={program.cameras} views={program.cameraViews} media={program.media} transports={live ? program.transports : NONE} labels={labels} onReady={() => ready(key)} />
    </div>
  ));
}
const NONE = {};

function Graphics({ graphics }: { graphics: ProgramFrame['graphics'] }) {
  const [shown, setShown] = useState<Array<ProgramFrame['graphics'][number] & { leaving: boolean }>>([]);
  useLayoutEffect(() => {
    setShown((all) => {
      const live = graphics.map((g) => ({ ...g, leaving: false }));
      const gone = all.filter((g) => g.config.animation !== 'none' && !graphics.some((x) => x.id === g.id)).map((g) => ({ ...g, leaving: true }));
      return [...live, ...gone];
    });
    const timer = setTimeout(() => setShown((all) => (all.some((g) => g.leaving) ? all.filter((g) => !g.leaving) : all)), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [graphics]);
  return shown.map((g) => <GraphicView key={`${g.id}-${g.since}`} graphic={g} since={g.since} leaving={g.leaving} />);
}

/** Everything the congregation sees. The output, the recording and the operator's monitor all draw this. */
export const ProgramStage = memo(function ProgramStage({ frame, labels = false }: { frame: OutputFrame; labels?: boolean }) {
  const { program, slide, theme, scale, sizes, lowerArea, bible, bibleSince } = frame;
  const over = program.scene !== null;
  const graphicsKey = JSON.stringify(program.graphics);
  const graphics = useMemo(() => program.graphics, [graphicsKey]);
  return (
    <MediaContext.Provider value={program.media}>
      <div style={{ containerType: 'size', position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background: '#000' }}>
        {!over && <ScriptureStage slide={slide} theme={theme} scale={scale} sizes={sizes} />}
        <Scenes program={program} labels={labels} />
        {over && program.scriptureStyle === 'bible' && <BibleReveal slide={slide} scale={scale} sizes={sizes} config={bible} since={bibleSince} monitor={labels} />}
        {over && slide && program.scriptureStyle !== 'bible' && <div style={{ position: 'absolute', inset: 0 }}>{program.scriptureStyle === 'full' ? <ScriptureStage slide={slide} theme={theme} scale={scale} sizes={sizes} /> : <ScriptureStage slide={slide} theme={theme} scale={scale} sizes={sizes} lower={lowerArea} />}</div>}
        <Graphics graphics={graphics} />
      </div>
    </MediaContext.Provider>
  );
});
