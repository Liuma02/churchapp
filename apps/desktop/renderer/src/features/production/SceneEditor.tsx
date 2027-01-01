import { FULL_FRAME, type Layer, type Scene } from '@studio/shared';
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import type { MouseEvent } from 'react';
import { Button, Hint, IconButton } from '../../components/controls';
import { Check, Choice, Colour, Field, PlaceFields, Slider } from '../../components/fields';
import { useProduction } from '../../stores/production';
import { useUi } from '../../stores/ui';

export const newLayer = <K extends Layer['kind']>(kind: K, extra: object): Layer => ({ id: crypto.randomUUID(), rect: FULL_FRAME, opacity: 1, visible: true, kind, ...extra }) as Layer;

/** The layers of one scene. The list shows the front layer first, as it is seen. */
export function SceneEditor({ scene, live, selected, onSelect, onChange, onClose }: { scene: Scene; live: boolean; selected: string | null; onSelect: (id: string | null) => void; onChange: (scene: Scene) => void; onClose: () => void }) {
  const { cameras, media } = useProduction((s) => s.library);
  const openMenu = useUi((s) => s.openMenu);
  const nameOf = (l: Layer): string => (l.kind === 'camera' ? (cameras.find((c) => c.id === l.cameraId)?.name ?? 'Removed camera') : l.kind === 'media' ? (media.find((m) => m.id === l.mediaId)?.name ?? 'Removed file') : 'Colour');
  const setLayers = (layers: Layer[]): void => onChange({ ...scene, layers });
  const layer = scene.layers.find((l) => l.id === selected) ?? null;
  const patch = (change: Partial<Layer>): void => { if (layer) setLayers(scene.layers.map((l) => (l === layer ? ({ ...l, ...change } as Layer) : l))); };
  const add = (made: Layer): void => { setLayers([...scene.layers, made]); onSelect(made.id); };
  const move = (l: Layer, by: 1 | -1): void => {
    const layers = [...scene.layers];
    const at = layers.indexOf(l);
    [layers[at], layers[at + by]] = [layers[at + by]!, layers[at]!];
    setLayers(layers);
  };
  const addMenu = (e: MouseEvent): void => openMenu(e, [
    ...cameras.map((c) => ({ label: c.name, run: () => add(newLayer('camera', { cameraId: c.id, fit: 'cover' })) })),
    ...(cameras.length ? ['separator' as const] : [{ label: 'No cameras yet', disabled: true, run: () => undefined }, 'separator' as const]),
    ...media.filter((m) => m.playable !== false).map((m) => ({ label: m.name, run: () => add(newLayer('media', { mediaId: m.id, fit: 'cover', loop: false, sound: true })) })),
    ...(media.length ? ['separator' as const] : []),
    { label: 'Colour', run: () => add(newLayer('colour', { colour: '#16181b' })) },
  ]);
  const file = layer?.kind === 'media' ? media.find((m) => m.id === layer.mediaId) : undefined;
  return (
    <div className="flex min-h-0 flex-1">
      <section aria-label="Layers" className="flex w-72 shrink-0 flex-col border-r border-line">
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line pl-3 pr-1.5"><h2 className="heading flex-1">Layers</h2><Button tone="quiet" disabled={scene.layers.length >= 8} onClick={addMenu}><Plus size={14} />Add layer</Button></div>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {scene.layers.length === 0 && <Hint>Add a camera, an image or a video. The layer at the top of the list is in front.</Hint>}
          {[...scene.layers].reverse().map((l) => (
            <li key={l.id} className={`flex items-center gap-0.5 border-b border-line pr-1 ${l.id === selected ? 'bg-accent-wash' : 'hover:bg-raised'}`}>
              <button type="button" aria-pressed={l.id === selected} onClick={() => onSelect(l.id)} className={`min-w-0 flex-1 truncate py-1.5 pl-3 text-left ${l.visible ? '' : 'text-ink-faint'}`}>{nameOf(l)}</button>
              <IconButton label={`Move ${nameOf(l)} forward`} className="!h-6 !w-6" disabled={scene.layers.at(-1) === l} onClick={() => move(l, 1)}><ArrowUp size={13} /></IconButton>
              <IconButton label={`Move ${nameOf(l)} back`} className="!h-6 !w-6" disabled={scene.layers[0] === l} onClick={() => move(l, -1)}><ArrowDown size={13} /></IconButton>
              <IconButton label={l.visible ? `Hide ${nameOf(l)}` : `Show ${nameOf(l)}`} className="!h-6 !w-6" onClick={() => setLayers(scene.layers.map((x) => (x === l ? { ...x, visible: !x.visible } : x)))}>{l.visible ? <Eye size={13} /> : <EyeOff size={13} />}</IconButton>
              <IconButton label={`Remove ${nameOf(l)}`} className="!h-6 !w-6" onClick={() => { setLayers(scene.layers.filter((x) => x !== l)); if (l.id === selected) onSelect(null); }}><Trash2 size={13} /></IconButton>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Layer settings" className="min-w-0 flex-1 overflow-y-auto p-3">
        <div className="mb-2 flex items-center gap-3">
          <input aria-label="Scene name" className="field w-56" maxLength={120} value={scene.name} onChange={(e) => onChange({ ...scene, name: e.target.value })} />
          <span className={`flex-1 ${live ? 'text-live' : 'text-ink-faint'}`}>{live ? 'This scene is live. Changes show at once.' : 'Changes are saved as you make them.'}</span>
          <Button tone="accent" onClick={onClose}>Done</Button>
        </div>
        {!layer ? <p className="py-2 text-ink-faint">Choose a layer to change its size, place and look. You can also drag it in the preview.</p> : (
          <div className="grid max-w-3xl grid-cols-1 gap-x-8 gap-y-1.5 xl:grid-cols-2">
            {layer.kind === 'camera' && <Choice label="Camera" value={String(layer.cameraId)} options={cameras.map((c) => [String(c.id), c.name] as const)} onChange={(v) => patch({ cameraId: Number(v) } as Partial<Layer>)} />}
            <PlaceFields rect={layer.rect} onChange={(rect) => patch({ rect })} />
            {layer.kind !== 'colour' && <Choice label="Fit" value={layer.fit} options={[['cover', 'Fill the box, trimming the edges'], ['contain', 'Show all of the picture']]} onChange={(fit) => patch({ fit })} />}
            <Slider label="Opacity" value={Math.round(layer.opacity * 100)} min={0} max={100} step={1} unit="%" onChange={(n) => patch({ opacity: n / 100 })} />
            {layer.kind === 'colour' && <Colour label="Colour" value={layer.colour} onChange={(colour) => patch({ colour } as Partial<Layer>)} />}
            {layer.kind === 'media' && file?.kind !== 'image' && <>
              <Check label="Repeat" text="Play again from the start at the end" checked={layer.loop} onChange={(loop) => patch({ loop } as Partial<Layer>)} />
              <Check label="Sound" text="Send its sound to the mixer" checked={layer.sound} onChange={(sound) => patch({ sound } as Partial<Layer>)} />
            </>}
            {layer.kind === 'media' && file?.kind === 'audio' && <Field label="Picture"><span className="text-ink-faint">This is sound only. Nothing is shown.</span></Field>}
          </div>
        )}
      </section>
    </div>
  );
}
