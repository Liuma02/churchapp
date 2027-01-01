import type { Recording } from '@studio/shared';
import { useState } from 'react';
import { Button, Empty, PanelHeader } from '../../components/controls';
import { clock } from '../../components/stage/GraphicView';
import { recordingUrl } from '../../components/stage/MediaContext';
import { call, unwrap } from '../../hooks/api';
import { updateSettings, useApp } from '../../stores/app';
import { isRunning, toggleRecording, useProduction } from '../../stores/production';
import { attempt, confirmDialog, promptDialog, useUi } from '../../stores/ui';

export const megabytes = (bytes: number): string => (bytes >= 1_073_741_824 ? `${(bytes / 1_073_741_824).toFixed(2)} GB` : `${(bytes / 1_048_576).toFixed(1)} MB`);

export function RecordingsView() {
  const recordings = useProduction((s) => s.recordings);
  const state = useProduction((s) => s.state);
  const { settings, info } = useApp();
  const openMenu = useUi((s) => s.openMenu);
  const [id, setId] = useState<number | null>(null);
  const [broken, setBroken] = useState<number | null>(null);
  const chosen = recordings.find((r) => r.id === id) ?? recordings.find((r) => r.status !== 'recording');
  const running = isRunning(state);
  const remove = async (r: Recording): Promise<void> => {
    if (!(await confirmDialog(`Delete “${r.name}”?`, 'The video file goes to the Recycle Bin.', 'Delete'))) return;
    setId(null);
    await attempt(async () => useProduction.setState({ recordings: unwrap(await window.studio.production.deleteRecording(r.id)) }));
  };
  const rename = async (r: Recording): Promise<void> => {
    const name = await promptDialog('Rename recording', 'Name in this list', r.name, 'Rename');
    if (name) await attempt(async () => useProduction.setState({ recordings: await call('recordings.rename', { id: r.id, name }) }));
  };
  const reveal = (r: Recording): Promise<unknown> => attempt(async () => unwrap(await window.studio.production.revealRecording(r.id)));
  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="Recordings">
        <label className="flex items-center gap-2 pr-2 text-ink-soft">Size<select aria-label="Recording size" className="field" disabled={running} value={settings.pictureSize} onChange={(e) => void updateSettings({ pictureSize: e.target.value as typeof settings.pictureSize })}><option value="1280x720">1280 × 720</option><option value="1920x1080">1920 × 1080</option></select></label>
        <Button tone={running ? 'live' : 'accent'} disabled={state.recording.status === 'starting' || state.recording.status === 'stopping'} onClick={toggleRecording}>{running ? 'Stop recording' : 'Start recording'}</Button>
      </PanelHeader>
      {recordings.length === 0 ? <Empty title="No recordings yet">A recording holds what the output shows and the sound from the mixer, as an MP4 file. Files are kept in {info?.recordingsPath}.</Empty> : (
        <div className="flex min-h-0 flex-1">
          <div className="w-96 shrink-0 overflow-y-auto border-r border-line">
            {recordings.map((r) => (
              <button key={r.id} type="button" aria-pressed={r.id === chosen?.id} onClick={() => setId(r.id)} onContextMenu={(e) => openMenu(e, [{ label: 'Show in folder', run: () => void reveal(r) }, { label: 'Rename', run: () => void rename(r) }, 'separator', { label: 'Delete', danger: true, disabled: r.status === 'recording', run: () => void remove(r) }])}
                className={`block w-full border-b border-line px-3 py-2 text-left ${r.id === chosen?.id ? 'bg-accent-wash' : 'hover:bg-raised'}`}>
                <span className="block truncate font-medium">{r.name}</span>
                <span className={`tabular-nums ${r.status === 'recording' ? 'text-live' : 'text-ink-faint'}`}>{r.status === 'recording' ? 'Recording now' : `${new Date(r.startedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}, ${r.durationMs === null ? 'length unknown' : clock(r.durationMs)}, ${megabytes(r.sizeBytes)}`}</span>
                {r.status === 'interrupted' && <span className="block text-live">Ended early. What was recorded is kept.</span>}
              </button>
            ))}
          </div>
          <div className="min-w-0 flex-1 overflow-y-auto p-4">
            {!chosen ? null : chosen.status === 'recording' ? <p className="text-ink-soft">This recording is still running.</p> : <>
              <video key={chosen.id} data-testid="recording-player" controls preload="metadata" src={recordingUrl(chosen.id)} onError={() => setBroken(chosen.id)} className="aspect-video w-full max-w-4xl rounded bg-black" />
              {broken === chosen.id && <p role="alert" className="mt-2 text-live">This file cannot be opened. It may have been moved or deleted.</p>}
              <div className="mt-3 flex flex-wrap items-center gap-2"><Button onClick={() => void reveal(chosen)}>Show in folder</Button><Button onClick={() => void rename(chosen)}>Rename</Button><Button tone="quiet" onClick={() => void remove(chosen)}>Delete</Button></div>
              <p className="mt-3 select-text break-all text-ink-faint">{chosen.path}, {chosen.width} × {chosen.height}</p>
            </>}
          </div>
        </div>
      )}
    </div>
  );
}
