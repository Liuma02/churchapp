import { phoneIdOf, type AudioChannel } from '@studio/shared';
import { useEffect, useRef, useState } from 'react';
import { Button, PanelHeader } from '../../components/controls';
import { Meter } from '../../components/Meter';
import { updateSettings, useApp } from '../../stores/app';
import { edit, onLevels, produce, useProduction } from '../../stores/production';
import { confirmDialog, useUi } from '../../stores/ui';

const DB_MARKS = [12, 0, -12, -24, -40, -60];

/** Moves at once under the finger and is stored shortly after it stops. */
function Fader({ label, value, meter, onChange }: { label: string; value: number; meter: number | 'master'; onChange: (db: number) => void }) {
  const [db, setDb] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => setDb(value), [value]);
  const move = (next: number): void => { setDb(next); clearTimeout(timer.current); timer.current = setTimeout(() => onChange(next), 40); };
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center gap-1.5">
      <div className="flex min-h-40 flex-1 items-stretch gap-2">
        <div className="relative w-6 text-right text-[11px] tabular-nums text-ink-faint">{DB_MARKS.map((m) => <span key={m} className="absolute right-0 -translate-y-1/2" style={{ top: `${((12 - m) / 72) * 100}%` }}>{m}</span>)}</div>
        <div className="relative w-5"><input type="range" aria-label={label} aria-valuetext={db <= -60 ? 'Silent' : `${db} dB`} min={-60} max={12} step={0.5} value={db} onChange={(e) => move(Number(e.target.value))} onDoubleClick={() => move(0)} title="Double-click for 0 dB" className="absolute inset-0 size-full accent-(--accent)" style={{ writingMode: 'vertical-lr', direction: 'rtl' }} /></div>
        <Meter vertical channel={meter} label={`${label} meter`} />
      </div>
      <span className="tabular-nums">{db <= -60 ? 'Silent' : `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`}</span>
    </div>
  );
}

function Strip({ channel, problem }: { channel: AudioChannel; problem: string | undefined }) {
  const openMenu = useUi((s) => s.openMenu);
  const isPhone = phoneIdOf(channel.deviceId ?? '') !== null;
  const save = (patch: Partial<AudioChannel>): void => { const { kind: _, ...rest } = { ...channel, ...patch }; void edit('audio.save', rest); };
  const toggle = (label: string, on: boolean, change: () => void, title: string, tone = 'border-accent bg-accent-wash text-accent') => <button type="button" aria-pressed={on} title={title} onClick={change} className={`h-6 flex-1 rounded border px-1 ${on ? tone : 'border-line-strong bg-raised hover:bg-hover'}`}>{label}</button>;
  return (
    <section aria-label={channel.name} className="flex w-40 shrink-0 flex-col gap-2 rounded border border-line bg-panel p-2.5" onContextMenu={(e) => { if (channel.kind === 'input') openMenu(e, [{ label: 'Remove', danger: true, run: () => void confirmDialog(`Remove “${channel.name}”?`, 'You can add it again.', 'Remove').then((yes) => { if (yes) void edit('audio.delete', { id: channel.id }); }) }]); }}>
      <div className="h-9"><div className="truncate font-medium" title={channel.name}>{channel.name}</div><div className={`truncate ${problem ? 'text-live' : 'text-ink-faint'}`} title={problem}>{problem ?? (channel.kind === 'media' ? 'Files in scenes' : isPhone ? 'Phone' : 'Input')}</div></div>
      <Fader label={`${channel.name} level`} value={channel.gainDb} meter={channel.id} onChange={(gainDb) => save({ gainDb })} />
      <div className="flex gap-1">{toggle('Mute', channel.muted, () => save({ muted: !channel.muted }), 'Silence this channel everywhere', 'border-live bg-live-wash text-live')}{toggle('Listen', channel.monitor, () => save({ monitor: !channel.monitor }), 'Play this channel on the speakers of this computer')}</div>
      {channel.kind === 'input' ? <div className="flex gap-1">{toggle('Low cut', channel.lowCut, () => save({ lowCut: !channel.lowCut }), 'Remove rumble below 100 Hz')}{toggle('Remove', false, () => void confirmDialog(`Remove “${channel.name}”?`, 'You can add it again.', 'Remove').then((yes) => { if (yes) void edit('audio.delete', { id: channel.id }); }), 'Remove this input')}</div> : <div className="h-6" />}
      {isPhone && <div className="flex">{toggle('Only when on screen', channel.whenShown, () => save({ whenShown: !channel.whenShown }), 'Hear this phone only while its camera is in the scene on air')}</div>}
    </section>
  );
}

/** "default" and "communications" are second names for devices that are already in the list. */
const listDevices = async (): Promise<MediaDeviceInfo[]> => (await navigator.mediaDevices.enumerateDevices()).filter((d) => !['default', 'communications', ''].includes(d.deviceId));

export function AudioView() {
  const audio = useProduction((s) => s.library.audio);
  const { masterGainDb, soundDelayMs, monitorDeviceId } = useApp((s) => s.settings);
  const cameras = useProduction((s) => s.library.cameras);
  const openMenu = useUi((s) => s.openMenu);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [problems, setProblems] = useState<Record<number, string>>({});
  useEffect(() => { void produce({ type: 'WATCH_AUDIO', watching: true }); return () => void produce({ type: 'WATCH_AUDIO', watching: false }); }, []);
  useEffect(() => onLevels((l) => setProblems((now) => (JSON.stringify(now) === JSON.stringify(l.problems) ? now : l.problems))), []);
  useEffect(() => {
    const read = (): void => void listDevices().then(setDevices);
    read();
    navigator.mediaDevices.addEventListener('devicechange', read);
    return () => navigator.mediaDevices.removeEventListener('devicechange', read);
  }, []);
  const choose = async (at: { clientX: number; clientY: number }): Promise<void> => {
    const phones = cameras.filter((c) => phoneIdOf(c.deviceId) !== null).map((c) => ({ deviceId: c.deviceId, label: c.name }));
    const inputs = [...phones, ...(await listDevices()).filter((d) => d.kind === 'audioinput')].filter((d) => !audio.some((a) => a.deviceId === d.deviceId));
    openMenu({ ...at, preventDefault: () => undefined }, inputs.length ? inputs.map((d) => ({ label: d.label || 'Input', run: () => add(d) })) : [{ label: 'No more inputs are connected', disabled: true, run: () => undefined }]);
  };
  const speakers = devices.filter((d) => d.kind === 'audiooutput');
  const add = (d: { deviceId: string; label: string }): void => void edit('audio.save', { id: null, name: d.label || 'Input', deviceId: d.deviceId, deviceLabel: d.label, gainDb: 0, muted: false, monitor: false, lowCut: false, whenShown: false, syncMs: 0 });
  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="Audio mixer"><Button tone="accent" onClick={(e) => void choose({ clientX: e.clientX, clientY: e.clientY })}>Add input</Button></PanelHeader>
      <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-3">
        {audio.map((a) => <Strip key={a.id} channel={a} problem={problems[a.id]} />)}
        <section aria-label="Master" className="flex w-44 shrink-0 flex-col gap-2 rounded border border-line-strong bg-raised p-2.5">
          <div className="h-9"><div className="font-medium">Master</div><div className="text-ink-faint">Recording and speakers</div></div>
          <Fader label="Master level" value={masterGainDb} meter="master" onChange={(db) => void updateSettings({ masterGainDb: db })} />
          <label className="text-ink-soft">Listen on<select aria-label="Speakers" className="field mt-1 w-full" value={monitorDeviceId ?? ''} onChange={(e) => void updateSettings({ monitorDeviceId: e.target.value || null })}><option value="">Windows default</option>{speakers.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}{monitorDeviceId && !speakers.some((d) => d.deviceId === monitorDeviceId) && <option value={monitorDeviceId}>Chosen speakers (not connected)</option>}</select></label>
          <label className="text-ink-soft" title="Raise this if lips move after the words in recordings.">Sound delay in recordings<span className="mt-1 flex items-center gap-2"><input type="range" aria-label="Sound delay in recordings" className="min-w-0 flex-1 accent-(--accent)" min={0} max={500} step={10} value={soundDelayMs} onChange={(e) => void updateSettings({ soundDelayMs: Number(e.target.value) })} /><span className="w-12 text-right tabular-nums">{soundDelayMs} ms</span></span></label>
        </section>
      </div>
      <p className="border-t border-line px-3 py-2 text-ink-faint">Inputs, phones included, go into recordings. Turn on Listen only when the microphone cannot hear the speakers, or it will howl. The virtual camera carries picture only.</p>
    </div>
  );
}
