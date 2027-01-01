import type { MediaItem } from '@studio/shared';
import { Film, Image, Music } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, Empty, PanelHeader, Segmented } from '../../components/controls';
import { clock } from '../../components/stage/GraphicView';
import { mediaUrl } from '../../components/stage/MediaContext';
import { unwrap } from '../../hooks/api';
import { edit, importMedia, useProduction } from '../../stores/production';
import { attempt, confirmDialog, promptDialog, useUi } from '../../stores/ui';
import { megabytes } from '../recordings/RecordingsView';

/** Opens a new file once, to learn whether it plays, how long it is and how large. */
export function MediaProbe() {
  const item = useProduction((s) => s.library.media.find((m) => m.playable === null));
  const done = useRef(new Set<number>());
  if (!item) return null;
  const report = (playable: boolean, e?: { durationMs?: number | null; width?: number; height?: number }): void => {
    if (done.current.has(item.id)) return;
    done.current.add(item.id);
    void edit('media.describe', { id: item.id, playable, durationMs: e?.durationMs ?? null, width: e?.width || null, height: e?.height || null });
  };
  const src = mediaUrl(item.id);
  return item.kind === 'image'
    ? <img key={item.id} hidden alt="" src={src} onLoad={(e) => report(true, { width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} onError={() => report(false)} />
    : <video key={item.id} hidden muted preload="auto" src={src} onLoadedData={(e) => { const v = e.currentTarget; report(item.kind === 'audio' || v.videoWidth > 0, { durationMs: Number.isFinite(v.duration) ? Math.round(v.duration * 1000) : null, width: v.videoWidth, height: v.videoHeight }); }} onError={() => report(false)} />;
}

const ICONS = { image: Image, video: Film, audio: Music } as const;
function Thumbnail({ item }: { item: MediaItem }) {
  const Icon = ICONS[item.kind];
  return (
    <div className="flex aspect-video items-center justify-center overflow-hidden rounded-sm bg-black">
      {item.playable === false || item.kind === 'audio' ? <Icon size={26} className="text-[#858a92]" /> : item.kind === 'image' ? <img src={mediaUrl(item.id)} alt="" loading="lazy" className="size-full object-contain" /> : <video src={`${mediaUrl(item.id)}#t=1`} muted preload="metadata" className="size-full object-contain" />}
    </div>
  );
}
const describe = (m: MediaItem): string => [m.width && m.height && `${m.width} × ${m.height}`, m.durationMs && clock(m.durationMs), megabytes(m.sizeBytes)].filter(Boolean).join(', ');

export function MediaView() {
  const media = useProduction((s) => s.library.media);
  const openMenu = useUi((s) => s.openMenu);
  const [kind, setKind] = useState<'all' | MediaItem['kind']>('all');
  const [id, setId] = useState<number | null>(null);
  const shown = kind === 'all' ? media : media.filter((m) => m.kind === kind);
  const chosen = media.find((m) => m.id === id) ?? null;
  useEffect(() => { if (chosen && !shown.includes(chosen)) setId(null); }, [chosen, shown]);
  const remove = async (m: MediaItem): Promise<void> => {
    if (await confirmDialog(`Delete “${m.name}”?`, 'The copy in the library is deleted, and scenes that use it lose it. Your original file is not touched.', 'Delete')) await attempt(async () => unwrap(await window.studio.production.deleteMedia(m.id)));
  };
  const rename = async (m: MediaItem): Promise<void> => { const name = await promptDialog('Rename file', 'Name', m.name, 'Rename'); if (name) await edit('media.rename', { id: m.id, name }); };
  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="Media Library"><Segmented label="Kind" value={kind} options={[['all', 'All'], ['image', 'Images'], ['video', 'Video'], ['audio', 'Audio']]} onChange={setKind} /><Button tone="accent" className="ml-2" onClick={() => void importMedia()}>Add files</Button></PanelHeader>
      {media.length === 0 ? <Empty title="No files yet" action={<Button tone="accent" onClick={() => void importMedia()}>Add files</Button>}>Add images, video and audio to use in scenes, graphics and scripture backgrounds. They are copied into the library, so the originals can be moved.</Empty> : (
        <div className="flex min-h-0 flex-1">
          <div className="min-w-0 flex-1 overflow-y-auto p-3"><div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
            {shown.map((m) => (
              <button key={m.id} type="button" data-testid="media-item" aria-pressed={m.id === id} onClick={() => setId(m.id)} onContextMenu={(e) => openMenu(e, [{ label: 'Rename', run: () => void rename(m) }, 'separator', { label: 'Delete', danger: true, run: () => void remove(m) }])} className={`rounded border p-1.5 text-left ${m.id === id ? 'border-accent bg-raised' : 'border-line hover:border-line-strong'}`}>
                <Thumbnail item={m} /><span className="mt-1.5 block truncate font-medium">{m.name}</span><span className={`block truncate tabular-nums ${m.playable === false ? 'text-live' : 'text-ink-faint'}`}>{m.playable === false ? 'Cannot be played' : describe(m)}</span>
              </button>
            ))}
          </div>{shown.length === 0 && <p className="text-ink-faint">No files of this kind.</p>}</div>
          {chosen && (
            <aside aria-label="Selected file" className="w-80 shrink-0 overflow-y-auto border-l border-line bg-panel p-3">
              {chosen.playable === false ? <p role="alert" className="text-live">This file uses a format that cannot be played here. Convert it to MP4 (H.264 and AAC), then add it again.</p> : chosen.kind === 'image' ? <img src={mediaUrl(chosen.id)} alt={chosen.name} className="w-full rounded bg-black" /> : chosen.kind === 'video' ? <video key={chosen.id} controls src={mediaUrl(chosen.id)} className="aspect-video w-full rounded bg-black" /> : <audio key={chosen.id} controls src={mediaUrl(chosen.id)} className="w-full" />}
              <p className="mt-2.5 break-words font-medium">{chosen.name}</p><p className="tabular-nums text-ink-faint">{describe(chosen)}</p><p className="break-all text-ink-faint">{chosen.originalName}</p>
              <div className="mt-3 flex gap-2"><Button onClick={() => void rename(chosen)}>Rename</Button><Button tone="quiet" onClick={() => void remove(chosen)}>Delete</Button></div>
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
