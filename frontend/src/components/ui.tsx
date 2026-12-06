import { useEffect, useState, type ReactNode } from 'react';
import { cleanScale } from '../utils/units';

// ---------- Numeric input ----------

interface BaseNumProps {
  unit?: string;
  placeholder?: string;
  disabled?: boolean;
  integer?: boolean;
  /** Require value > 0. */
  positive?: boolean;
  min?: number;
  max?: number;
  /** Require value < exclusiveMax. */
  exclusiveMax?: number;
  className?: string;
  title?: string;
  ariaLabel?: string;
}

interface InternalNumProps extends BaseNumProps {
  value: number | null | undefined;
  allowEmpty: boolean;
  onCommit: (v: number | null) => void;
}

const fmtValue = (v: number | null | undefined): string =>
  v === null || v === undefined || !Number.isFinite(v) ? '' : String(v);

function NumInput(props: InternalNumProps) {
  const { value, allowEmpty, onCommit, unit, placeholder, disabled, className = '', title, ariaLabel } =
    props;
  const [text, setText] = useState(fmtValue(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setText(fmtValue(value));
  }, [value, focused]);

  const parse = (s: string): { ok: boolean; v: number | null } => {
    const t = s.trim();
    if (t === '') return { ok: allowEmpty, v: null };
    const v = Number(t);
    if (!Number.isFinite(v)) return { ok: false, v: null };
    if (props.integer && !Number.isInteger(v)) return { ok: false, v: null };
    if (props.positive && !(v > 0)) return { ok: false, v: null };
    if (props.min !== undefined && v < props.min) return { ok: false, v: null };
    if (props.max !== undefined && v > props.max) return { ok: false, v: null };
    if (props.exclusiveMax !== undefined && !(v < props.exclusiveMax)) return { ok: false, v: null };
    return { ok: true, v };
  };

  const invalid = focused && !parse(text).ok;

  const commit = () => {
    const r = parse(text);
    if (!r.ok) {
      setText(fmtValue(value));
      return;
    }
    if (r.v !== (value ?? null)) onCommit(r.v);
  };

  return (
    <div className={`relative flex items-center ${className}`}>
      <input
        type="text"
        inputMode="decimal"
        aria-label={ariaLabel}
        title={title}
        disabled={disabled}
        placeholder={placeholder}
        value={text}
        onFocus={() => setFocused(true)}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          commit();
          setFocused(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setText(fmtValue(value));
            setFocused(false);
            (e.target as HTMLInputElement).blur();
          }
        }}
        className={`w-full min-w-0 rounded border bg-slate-950/70 py-1 pl-2 font-mono text-xs text-slate-100 outline-none transition placeholder:text-slate-600 focus:bg-slate-950 disabled:cursor-not-allowed disabled:opacity-40 ${
          unit ? 'pr-9' : 'pr-2'
        } ${invalid ? 'border-red-500 focus:border-red-500' : 'border-slate-700 focus:border-sky-500'}`}
      />
      {unit && (
        <span className="pointer-events-none absolute right-2 text-[10px] text-slate-500">{unit}</span>
      )}
    </div>
  );
}

export function NumField(props: BaseNumProps & { value: number; onChange: (v: number) => void }) {
  const { onChange, value, ...rest } = props;
  return (
    <NumInput
      {...rest}
      value={value}
      allowEmpty={false}
      onCommit={(v) => {
        if (v !== null) onChange(v);
      }}
    />
  );
}

export function OptionalNumField(
  props: BaseNumProps & { value: number | null | undefined; onChange: (v: number | null) => void },
) {
  const { onChange, value, ...rest } = props;
  return <NumInput {...rest} value={value} allowEmpty onCommit={onChange} />;
}

/** Numeric input backed by SI base units internally, scaled by `factor` for display/editing. */
export function ScaledNumField(
  props: BaseNumProps & { value: number; factor: number; onChange: (siVal: number) => void },
) {
  const { value, factor, onChange, ...rest } = props;
  return (
    <NumField
      {...rest}
      value={cleanScale(value, factor)}
      onChange={(disp) => onChange(cleanScale(disp, 1 / factor))}
    />
  );
}

/** Optional numeric input backed by SI base units internally, scaled by `factor` for display/editing. */
export function ScaledOptionalNumField(
  props: BaseNumProps & {
    value: number | null | undefined;
    factor: number;
    onChange: (siVal: number | null) => void;
  },
) {
  const { value, factor, onChange, ...rest } = props;
  return (
    <OptionalNumField
      {...rest}
      value={value === null || value === undefined ? null : cleanScale(value, factor)}
      onChange={(disp) => onChange(disp === null ? null : cleanScale(disp, 1 / factor))}
    />
  );
}

/** Compact segmented toggle for switching units or meshing modes. */
export function SegmentedToggle<T extends string>(props: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
}) {
  return (
    <div
      role="group"
      aria-label={props.ariaLabel}
      className="inline-flex items-center rounded border border-slate-700 bg-slate-950/80 p-0.5"
    >
      {props.options.map((opt) => {
        const active = opt.value === props.value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => props.onChange(opt.value)}
            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold transition ${
              active
                ? 'bg-sky-600 text-white shadow-xs'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

// ---------- Layout primitives ----------

export function Section(props: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-800 bg-slate-900/60">
      <header className="flex items-center justify-between gap-2 border-b border-slate-800 px-3 py-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
          {props.title}
        </h3>
        {props.actions && <div className="flex items-center gap-1.5">{props.actions}</div>}
      </header>
      <div className="space-y-3 p-3">{props.children}</div>
    </section>
  );
}

export function FieldRow(props: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] items-center gap-2">
      <div className="min-w-0">
        <div className="truncate text-xs text-slate-300">{props.label}</div>
        {props.hint && <div className="truncate text-[10px] text-slate-500">{props.hint}</div>}
      </div>
      {props.children}
    </div>
  );
}

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const BTN_VARIANTS: Record<BtnVariant, string> = {
  primary: 'bg-sky-600 text-white hover:bg-sky-500 border-sky-500',
  secondary: 'bg-slate-800 text-slate-200 hover:bg-slate-700 border-slate-700',
  ghost: 'bg-transparent text-slate-300 hover:bg-slate-800 border-transparent',
  danger: 'bg-transparent text-red-300 hover:bg-red-500/15 border-red-500/40',
};

export function Btn(props: {
  children: ReactNode;
  onClick?: () => void;
  variant?: BtnVariant;
  size?: 'xs' | 'sm' | 'md';
  disabled?: boolean;
  title?: string;
  className?: string;
}) {
  const { variant = 'secondary', size = 'sm' } = props;
  const sizeCls =
    size === 'xs' ? 'px-2 py-0.5 text-[11px]' : size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-2 text-sm';
  return (
    <button
      type="button"
      title={props.title}
      onClick={props.onClick}
      disabled={props.disabled}
      className={`inline-flex items-center justify-center gap-1 rounded border font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${BTN_VARIANTS[variant]} ${sizeCls} ${props.className ?? ''}`}
    >
      {props.children}
    </button>
  );
}

export function IconBtn(props: { onClick: () => void; title: string; children: ReactNode }) {
  return (
    <button
      type="button"
      title={props.title}
      aria-label={props.title}
      onClick={props.onClick}
      className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-500 transition hover:bg-red-500/15 hover:text-red-300"
    >
      {props.children}
    </button>
  );
}

export function SelectField(props: {
  value: string;
  onChange: (v: string) => void;
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  return (
    <select
      aria-label={props.ariaLabel}
      disabled={props.disabled}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
      className={`min-w-0 rounded border border-slate-700 bg-slate-950/70 px-1.5 py-1 text-xs text-slate-100 outline-none focus:border-sky-500 disabled:opacity-40 ${props.className ?? ''}`}
    >
      {props.children}
    </select>
  );
}

export function Hint(props: { children: ReactNode }) {
  return <p className="text-[11px] leading-relaxed text-slate-500">{props.children}</p>;
}

export function Callout(props: { tone: 'error' | 'warning' | 'info' | 'success'; children: ReactNode }) {
  const tones = {
    error: 'border-red-500/40 bg-red-500/10 text-red-200',
    warning: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
    info: 'border-sky-500/30 bg-sky-500/10 text-sky-200',
    success: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
  } as const;
  return (
    <div className={`rounded border px-2.5 py-2 text-[11px] leading-relaxed ${tones[props.tone]}`}>
      {props.children}
    </div>
  );
}

export const TH = 'px-1 py-1 text-left text-[10px] font-semibold uppercase tracking-wide text-slate-500';
export const TD = 'px-1 py-0.5 align-middle';
