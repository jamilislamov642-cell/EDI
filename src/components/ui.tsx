import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { AlertTriangle, Info, X } from 'lucide-react';
import type { DecisionStatus, ProvenanceKind, ProjectStatus, SourceStatus } from '@/types/models';
import { PROVENANCE_META } from '@/types/models';

// ---------------------------------------------------------------------------
// Tones and badges
// ---------------------------------------------------------------------------

export type Tone = 'lime' | 'teal' | 'sky' | 'amber' | 'rose' | 'violet' | 'muted';

export const TONE_STYLE: Record<Tone, { color: string; bg: string; border: string }> = {
  lime: { color: 'var(--c-lime)', bg: 'var(--c-lime-soft)', border: 'rgba(184, 243, 74, 0.34)' },
  teal: { color: 'var(--c-teal)', bg: 'var(--c-teal-soft)', border: 'rgba(56, 214, 195, 0.34)' },
  sky: { color: 'var(--c-sky)', bg: 'var(--c-sky-soft)', border: 'rgba(114, 167, 255, 0.34)' },
  amber: { color: 'var(--c-amber)', bg: 'var(--c-amber-soft)', border: 'rgba(244, 184, 96, 0.34)' },
  rose: { color: 'var(--c-rose)', bg: 'var(--c-rose-soft)', border: 'rgba(240, 113, 120, 0.34)' },
  violet: { color: 'var(--c-violet)', bg: 'var(--c-violet-soft)', border: 'rgba(181, 156, 255, 0.34)' },
  muted: { color: 'var(--c-muted)', bg: 'var(--c-panel-3)', border: 'var(--c-line-strong)' },
};

export function Badge({
  tone = 'muted',
  children,
  icon,
  title,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  icon?: ReactNode;
  title?: string;
  className?: string;
}) {
  const s = TONE_STYLE[tone];
  return (
    <span className={clsx('badge', className)} style={{ color: s.color, backgroundColor: s.bg, border: `1px solid ${s.border}` }} title={title}>
      {icon}
      {children}
    </span>
  );
}

export function Dot({ tone = 'muted', pulse = false }: { tone?: Tone; pulse?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={clsx('inline-block h-2 w-2 rounded-full shrink-0', pulse && 'motion-safe:animate-pulse')}
      style={{ backgroundColor: TONE_STYLE[tone].color }}
    />
  );
}

const PROVENANCE_TONE: Record<ProvenanceKind, Tone> = {
  'verified-fact': 'teal',
  'public-guidance': 'sky',
  'external-market': 'violet',
  'model-estimate': 'amber',
  'demo-data': 'lime',
  unknown: 'muted',
};

export function ProvenanceBadge({ kind, className }: { kind: ProvenanceKind; className?: string }) {
  const meta = PROVENANCE_META[kind];
  return (
    <Badge tone={PROVENANCE_TONE[kind]} title={`${meta.label}: ${meta.description}`} className={className}>
      {meta.short}
    </Badge>
  );
}

export function provenanceTone(kind: ProvenanceKind): Tone {
  return PROVENANCE_TONE[kind];
}

export function StatusBadge({ label, tone, title }: { label: string; tone: Tone; title?: string }) {
  return (
    <Badge tone={tone} title={title}>
      {label}
    </Badge>
  );
}

const DECISION_TONE: Record<DecisionStatus, Tone> = {
  Draft: 'sky',
  'In review': 'amber',
  'Approved for further assessment': 'teal',
  'Changes requested': 'rose',
  Archived: 'muted',
};

export function DecisionStatusBadge({ status }: { status: DecisionStatus }) {
  return <Badge tone={DECISION_TONE[status]}>{status}</Badge>;
}

const PROJECT_TONE: Record<ProjectStatus, Tone> = {
  Operating: 'teal',
  'Active development': 'sky',
  'Under review': 'amber',
  Proposal: 'muted',
};

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  return <Badge tone={PROJECT_TONE[status]}>{status}</Badge>;
}

const SOURCE_TONE: Record<SourceStatus, Tone> = {
  snapshot: 'teal',
  refreshed: 'lime',
  stale: 'amber',
  unavailable: 'muted',
};

export function SourceStatusBadge({ status }: { status: SourceStatus }) {
  const label = status === 'snapshot' ? 'Verified snapshot' : status === 'refreshed' ? 'Refreshed' : status === 'stale' ? 'Stale' : 'Unavailable';
  return <Badge tone={SOURCE_TONE[status]}>{label}</Badge>;
}

// ---------------------------------------------------------------------------
// Tooltip (hover + keyboard focus)
// ---------------------------------------------------------------------------

const TIP_SIDE: Record<string, string> = {
  top: 'bottom-full left-1/2 -translate-x-1/2 mb-2',
  bottom: 'top-full left-1/2 -translate-x-1/2 mt-2',
  left: 'right-full top-1/2 -translate-y-1/2 mr-2',
  right: 'left-full top-1/2 -translate-y-1/2 ml-2',
};

export function Tip({
  content,
  children,
  side = 'top',
  className,
  wide = false,
}: {
  content: ReactNode;
  children: ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  className?: string;
  wide?: boolean;
}) {
  if (!content) return <>{children}</>;
  return (
    <span className={clsx('group/tip relative inline-flex items-center', className)} tabIndex={0}>
      {children}
      <span
        role="tooltip"
        className={clsx(
          'pointer-events-none hidden group-hover/tip:block group-focus-within/tip:block',
          'absolute z-[90] rounded-lg border border-line bg-panel3 px-2.5 py-1.5 text-left text-[11.5px] font-medium leading-snug text-ink shadow-lg',
          wide ? 'w-[300px] whitespace-normal' : 'w-max max-w-[250px] whitespace-normal',
          TIP_SIDE[side],
        )}
        style={{ boxShadow: 'var(--c-shadow)' }}
      >
        {content}
      </span>
    </span>
  );
}

export function InfoTip({ content, side = 'top', wide = true }: { content: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right'; wide?: boolean }) {
  return (
    <Tip content={content} side={side} wide={wide}>
      <span
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-faint hover:text-ink cursor-help"
        aria-label={typeof content === 'string' ? content : 'More information'}
        role="img"
      >
        <Info size={13} />
      </span>
    </Tip>
  );
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, className, children, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={clsx('btn', `btn-${variant}`, size === 'sm' && 'btn-sm', size === 'lg' && 'btn-lg', !children && 'px-0 w-9', className)}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
});

export function IconButton({
  label,
  onClick,
  children,
  active = false,
  className,
  disabled,
  pressed,
}: {
  label: string;
  onClick?: () => void;
  children: ReactNode;
  active?: boolean;
  className?: string;
  disabled?: boolean;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={clsx(
        'inline-flex h-8 w-8 items-center justify-center rounded-lg border text-muted transition-colors',
        active ? 'border-lime/50 bg-[var(--c-lime-soft)] text-lime' : 'border-transparent hover:bg-panel3 hover:text-ink',
        'disabled:opacity-40 disabled:cursor-not-allowed',
        className,
      )}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Form helpers
// ---------------------------------------------------------------------------

export function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
  className,
  tip,
}: {
  label: string;
  htmlFor?: string;
  error?: string | null;
  hint?: string;
  children: ReactNode;
  className?: string;
  tip?: ReactNode;
}) {
  return (
    <div className={className}>
      <div className="mb-1 flex items-center gap-1.5">
        <label htmlFor={htmlFor} className="label !mb-0">
          {label}
        </label>
        {tip ? <InfoTip content={tip} /> : null}
      </div>
      {children}
      {error ? (
        <p className="mt-1 flex items-start gap-1 text-[11.5px] leading-snug text-rose" role="alert">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p className="mt-1 text-[11.5px] leading-snug text-faint">{hint}</p>
      ) : null}
    </div>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
  size = 'md',
}: {
  options: Array<{ value: T; label: ReactNode; title?: string }>;
  value: T;
  onChange: (v: T) => void;
  ariaLabel: string;
  className?: string;
  size?: 'sm' | 'md';
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={clsx('inline-flex rounded-[10px] border border-line bg-bg p-0.5', className)}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            title={o.title}
            aria-pressed={active}
            onClick={() => onChange(o.value)}
            className={clsx(
              'rounded-lg font-medium transition-colors whitespace-nowrap',
              size === 'sm' ? 'px-2.5 py-1 text-[11.5px]' : 'px-3 py-1.5 text-[12.5px]',
              active ? 'bg-[var(--c-lime-soft)] text-lime shadow-sm' : 'text-muted hover:text-ink',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Tabs({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: Array<{ id: string; label: string; icon?: ReactNode }>;
  value: string;
  onChange: (id: string) => void;
  className?: string;
}) {
  return (
    <div role="tablist" className={clsx('flex items-center gap-1 overflow-x-auto border-b border-line', className)}>
      {tabs.map((t) => {
        const active = t.id === value;
        return (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(t.id)}
            className={clsx(
              'relative inline-flex items-center gap-1.5 whitespace-nowrap px-3.5 py-2.5 text-[13px] font-medium transition-colors',
              active ? 'text-ink' : 'text-muted hover:text-ink',
            )}
          >
            {t.icon}
            {t.label}
            {active ? <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-lime" aria-hidden="true" /> : null}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modal / drawer / confirm
// ---------------------------------------------------------------------------

const MODAL_SIZE: Record<string, string> = {
  sm: 'max-w-md',
  md: 'max-w-xl',
  lg: 'max-w-3xl',
  xl: 'max-w-5xl',
};

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  labelledBy,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  labelledBy?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    if (panel) panel.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      }
      if (e.key === 'Tab' && panel) {
        const focusables = Array.from(
          panel.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])'),
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey, true);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = prevOverflow;
      previous?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div
      className="fade-in fixed inset-0 z-[70] flex items-end justify-center overflow-y-auto p-0 sm:items-center sm:p-6"
      style={{ backgroundColor: 'var(--c-overlay)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy ?? titleId}
        tabIndex={-1}
        className={clsx(
          'flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-line bg-panel shadow-2xl sm:rounded-2xl',
          MODAL_SIZE[size],
        )}
        style={{ boxShadow: 'var(--c-shadow)' }}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h2 id={titleId} className="text-[15px] font-semibold text-ink">
              {title}
            </h2>
            {description ? <p className="mt-0.5 text-[12.5px] leading-snug text-muted">{description}</p> : null}
          </div>
          <IconButton label="Close dialog" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-panel2 px-5 py-3">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  body,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'primary',
  busy = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  body: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  busy?: boolean;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} disabled={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-[13px] leading-relaxed text-muted">{body}</div>
    </Modal>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  widthClass = 'w-full sm:w-[430px]',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  widthClass?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Let a modal stacked above the drawer handle Escape first.
        const top = document.querySelector('[role="dialog"][aria-modal="true"]');
        if (top && top !== panelRef.current) return;
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex justify-end" role="presentation">
      <div className="fade-in absolute inset-0" style={{ backgroundColor: 'var(--c-overlay)' }} onMouseDown={onClose} />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={clsx('fade-in relative flex h-full flex-col border-l border-line bg-panel shadow-2xl', widthClass)}
        style={{ boxShadow: 'var(--c-shadow)' }}
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3.5">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
            {subtitle ? <div className="mt-0.5 text-[12px] leading-snug text-muted">{subtitle}</div> : null}
          </div>
          <IconButton label={`Close ${title}`} onClick={onClose}>
            <X size={16} />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer ? <div className="border-t border-line bg-panel2 px-4 py-3">{footer}</div> : null}
      </aside>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// Misc display helpers
// ---------------------------------------------------------------------------

export function Card({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={clsx('card', className)} {...rest}>
      {children}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  body,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  body?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx('flex flex-col items-center justify-center px-6 py-10 text-center', className)}>
      {icon ? (
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-panel2 text-muted">{icon}</div>
      ) : null}
      <p className="text-[14px] font-semibold text-ink">{title}</p>
      {body ? <div className="mt-1 max-w-md text-[12.5px] leading-relaxed text-muted">{body}</div> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Sparkline({
  values,
  tone = 'lime',
  width = 92,
  height = 28,
  label,
}: {
  values: number[];
  tone?: Tone;
  width?: number;
  height?: number;
  label?: string;
}) {
  if (values.length < 2) return <span className="text-[11px] text-faint">—</span>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 3;
  const pts = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (width - pad * 2);
    const y = height - pad - ((v - min) / span) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const color = TONE_STYLE[tone].color;
  const last = pts[pts.length - 1].split(',').map(Number);
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label ?? 'Trend sparkline'}>
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="2.4" fill={color} />
    </svg>
  );
}

export function Meter({ value, tone = 'lime', label, height = 6 }: { value: number; tone?: Tone; label?: string; height?: number }) {
  const pct = Math.max(0, Math.min(1, value));
  return (
    <div
      role="progressbar"
      aria-label={label ?? 'Progress'}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct * 100)}
      className="w-full overflow-hidden rounded-full bg-panel3"
      style={{ height }}
    >
      <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${pct * 100}%`, backgroundColor: TONE_STYLE[tone].color }} />
    </div>
  );
}

export function Callout({
  tone = 'sky',
  icon,
  title,
  children,
  className,
  action,
}: {
  tone?: Tone;
  icon?: ReactNode;
  title?: string;
  children?: ReactNode;
  className?: string;
  action?: ReactNode;
}) {
  const s = TONE_STYLE[tone];
  return (
    <div
      className={clsx('flex items-start gap-3 rounded-xl border px-3.5 py-3 text-[12.5px] leading-relaxed', className)}
      style={{ borderColor: s.border, backgroundColor: s.bg }}
    >
      {icon ? <span className="mt-0.5 shrink-0" style={{ color: s.color }}>{icon}</span> : null}
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold" style={{ color: s.color }}>{title}</p> : null}
        {children ? <div className="text-ink/90">{children}</div> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function Spinner({ size = 14, label }: { size?: number; label?: string }) {
  return (
    <span
      role="status"
      aria-label={label ?? 'Loading'}
      className="inline-block animate-spin rounded-full border-2 border-current border-t-transparent"
      style={{ width: size, height: size }}
    />
  );
}
