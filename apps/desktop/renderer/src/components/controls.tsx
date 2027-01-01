import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'default' | 'accent' | 'live' | 'quiet' };
const TONES = {
  default: 'border-line-strong bg-raised hover:bg-hover',
  accent: 'border-transparent bg-accent text-accent-ink font-medium hover:brightness-110',
  live: 'border-transparent bg-live text-white font-medium hover:brightness-110',
  quiet: 'border-transparent hover:bg-hover text-ink-soft hover:text-ink',
} as const;

export function Button({ tone = 'default', className = '', ...rest }: ButtonProps) {
  return <button type="button" className={`inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded border px-2.5 disabled:pointer-events-none disabled:opacity-45 ${TONES[tone]} ${className}`} {...rest} />;
}
/** An icon on its own always carries its name, for the tooltip and for screen readers. */
export function IconButton({ label, className = '', ...rest }: Omit<ButtonProps, 'title' | 'aria-label'> & { label: string }) {
  return <Button tone="quiet" title={label} aria-label={label} className={`w-7 !px-0 ${className}`} {...rest} />;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
      <p className="font-medium text-ink">{title}</p>
      {children && <div className="max-w-sm text-ink-soft">{children}</div>}
      {action && <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
export const Hint = ({ children }: { children: ReactNode }) => <p className="px-3 py-2 text-ink-faint">{children}</p>;
export function Spinner({ label }: { label: string }) {
  return <div role="status" className="flex h-full items-center justify-center gap-2.5 text-ink-soft"><span className="size-3.5 animate-spin rounded-full border-2 border-line-strong border-t-accent" />{label}</div>;
}
export function PanelHeader({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line pl-3 pr-1.5"><h2 className="heading min-w-0 flex-1 truncate">{title}</h2>{children}</div>;
}
export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: ReadonlyArray<readonly [T, string]>; onChange: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex h-7 rounded border border-line-strong bg-app p-px">
      {options.map(([id, text]) => (
        <button key={id} type="button" role="radio" aria-checked={value === id} onClick={() => onChange(id)}
          className={`whitespace-nowrap rounded-[3px] px-2 ${value === id ? 'bg-hover font-medium text-ink' : 'text-ink-soft hover:text-ink'}`}>{text}</button>
      ))}
    </div>
  );
}
