import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useApp, type ToastTone } from '@/store/AppStore';
import { TONE_STYLE, type Tone } from '@/components/ui';

const TOAST_TONE: Record<ToastTone, { tone: Tone; icon: React.ReactNode }> = {
  info: { tone: 'sky', icon: <Info size={15} /> },
  success: { tone: 'teal', icon: <CheckCircle2 size={15} /> },
  warning: { tone: 'amber', icon: <AlertTriangle size={15} /> },
  error: { tone: 'rose', icon: <XCircle size={15} /> },
};

export function Toasts() {
  const { toasts, dismissToast } = useApp();
  if (toasts.length === 0) return null;
  return (
    <div className="no-print pointer-events-none fixed bottom-4 right-4 z-[100] flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite" aria-atomic="false">
      {toasts.map((t) => {
        const meta = TOAST_TONE[t.tone];
        const s = TONE_STYLE[meta.tone];
        return (
          <div
            key={t.id}
            role="status"
            className="toast-in pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-panel3 px-3.5 py-2.5 text-[12.5px] text-ink shadow-xl"
            style={{ borderColor: s.border, boxShadow: 'var(--c-shadow)' }}
          >
            <span className="mt-0.5 shrink-0" style={{ color: s.color }}>
              {meta.icon}
            </span>
            <p className="min-w-0 flex-1 leading-snug">{t.message}</p>
            <button
              type="button"
              aria-label="Dismiss notification"
              className="shrink-0 rounded p-0.5 text-faint hover:bg-panel2 hover:text-ink"
              onClick={() => dismissToast(t.id)}
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
