import type { ReactNode } from 'react';
import clsx from 'clsx';

/** Card with a consistent header row: title, subtitle and optional action. */
export function SectionCard({
  title,
  subtitle,
  action,
  className,
  bodyClassName,
  id,
  children,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className={clsx('card flex min-w-0 flex-col p-4', className)}>
      {title || action ? (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {title ? <h3 className="text-[13.5px] font-semibold leading-snug text-ink">{title}</h3> : null}
            {subtitle ? <p className="mt-0.5 max-w-3xl text-[11.5px] leading-snug text-muted">{subtitle}</p> : null}
          </div>
          {action ? <div className="min-w-0 max-w-full">{action}</div> : null}
        </div>
      ) : null}
      <div className={clsx('min-w-0 flex-1', bodyClassName)}>{children}</div>
    </section>
  );
}
