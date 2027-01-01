import { X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useUi, type DialogRequest } from '../stores/ui';
import { Button, IconButton } from './controls';

export function ContextMenu() {
  const menu = useUi((s) => s.menu);
  const close = useUi((s) => s.closeMenu);
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!menu || !box) return;
    setPlace({ left: Math.max(4, Math.min(menu.x, innerWidth - box.width - 4)), top: Math.max(4, Math.min(menu.y, innerHeight - box.height - 4)) });
    const before = document.activeElement as HTMLElement | null;
    ref.current?.querySelector('button')?.focus();
    return () => before?.focus();
  }, [menu]);
  if (!menu) return null;
  const move = (step: number): void => {
    const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    items[(items.indexOf(document.activeElement as HTMLButtonElement) + step + items.length) % items.length]?.focus();
  };
  return (
    <div className="fixed inset-0 z-40" onMouseDown={close} onContextMenu={(e) => { e.preventDefault(); close(); }}>
      <div ref={ref} role="menu" style={place} onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(); }
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
        }}
        className="absolute min-w-52 rounded-md border border-line-strong bg-raised p-1 shadow-xl shadow-black/40">
        {menu.items.map((item, i) => item === 'separator' ? <div key={i} className="my-1 border-t border-line" /> : (
          <button key={i} type="button" role="menuitem" disabled={item.disabled} onClick={() => { close(); item.run(); }}
            className={`flex h-7 w-full items-center gap-6 rounded px-2 text-left hover:bg-hover focus:bg-hover focus:outline-none disabled:opacity-40 ${item.danger ? 'text-live' : ''}`}>
            <span className="flex-1">{item.label}</span>{item.shortcut && <span className="text-ink-faint">{item.shortcut}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Dialog() {
  const request = useUi((s) => s.dialog);
  return request && <DialogBox key={request.title} request={request} />;
}
function DialogBox({ request }: { request: DialogRequest }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState(request.input?.value ?? '');
  useEffect(() => { ref.current?.showModal(); ref.current?.querySelector('input')?.select(); }, []);
  const ready = !request.input || value.trim().length > 0;
  return (
    <dialog ref={ref} aria-label={request.title} onCancel={(e) => { e.preventDefault(); request.resolve(null); }} onKeyDown={(e) => e.stopPropagation()}
      className="m-auto w-96 rounded-md border border-line-strong bg-raised p-4 text-ink shadow-2xl backdrop:bg-black/50">
      <form onSubmit={(e) => { e.preventDefault(); if (ready) request.resolve(value.trim()); }}>
        <h2 className="text-[15px] font-semibold">{request.title}</h2>
        {request.body && <div className="mt-2 text-ink-soft">{request.body}</div>}
        {request.input && <label className="mt-3 block"><span className="mb-1 block text-ink-soft">{request.input.label}</span><input className="field w-full" maxLength={120} value={value} onChange={(e) => setValue(e.target.value)} /></label>}
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={() => request.resolve(null)}>Cancel</Button>
          <Button type="submit" tone={request.danger ? 'live' : 'accent'} disabled={!ready}>{request.confirm}</Button>
        </div>
      </form>
    </dialog>
  );
}

export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  const dismiss = useUi((s) => s.dismiss);
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed bottom-14 right-3 z-50 flex w-80 flex-col gap-1.5">
      {toasts.map((t) => (
        <div key={t.id} className={`pointer-events-auto flex items-start gap-2 rounded border bg-raised py-1.5 pl-3 pr-1 shadow-lg shadow-black/30 ${t.tone === 'error' ? 'border-live' : 'border-line-strong'}`}>
          <span className="flex-1 py-0.5">{t.text}</span><IconButton label="Dismiss" className="!h-6 !w-6" onClick={() => dismiss(t.id)}><X size={13} /></IconButton>
        </div>
      ))}
    </div>
  );
}
