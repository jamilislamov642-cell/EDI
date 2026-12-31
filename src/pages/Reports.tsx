import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, FileJson, FileText, Info, Printer, RefreshCw, ShieldCheck } from 'lucide-react';
import clsx from 'clsx';
import { useApp } from '@/store/AppStore';
import { SectionCard } from '@/components/SectionCard';
import { Badge, Button, Callout, InfoTip } from '@/components/ui';
import { makeActivity } from '@/store/factories';
import {
  REPORT_PRODUCT_NOTICE,
  REPORT_TYPES,
  buildReportDoc,
  reportTypeFromParam,
  type ReportDoc,
  type ReportSection,
  type ReportTable,
  type ReportType,
} from '@/domain/reports';
import { downloadTextFile } from '@/domain/export';
import { fmtDateTime } from '@/domain/format';

const CALLOUT_TONE: Record<NonNullable<ReportSection['callout']>['tone'], 'amber' | 'sky' | 'teal' | 'lime'> = {
  amber: 'amber',
  sky: 'sky',
  teal: 'teal',
  lime: 'lime',
};

export default function Reports() {
  const { state, dispatch, getMeta, toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();

  const type = reportTypeFromParam(searchParams.get('type'));
  const projectParam = searchParams.get('project') ?? undefined;
  const decisionParam = searchParams.get('decision') ?? undefined;
  const idsParam = searchParams.get('ids');
  const scenarioIds = useMemo(() => (idsParam ? idsParam.split(',').filter(Boolean) : undefined), [idsParam]);
  const scenarioKey = scenarioIds ? scenarioIds.join(',') : '';
  const configKey = `${type}|${projectParam ?? ''}|${decisionParam ?? ''}|${scenarioKey}`;

  const [stamp, setStamp] = useState<{ key: string; at: string }>(() => ({ key: configKey, at: new Date().toISOString() }));
  useEffect(() => {
    if (stamp.key !== configKey) setStamp({ key: configKey, at: new Date().toISOString() });
  }, [configKey, stamp.key]);

  const effectiveAt = stamp.key === configKey ? stamp.at : new Date().toISOString();

  const doc: ReportDoc = useMemo(
    () =>
      buildReportDoc(
        { type, projectId: projectParam, decisionId: decisionParam, scenarioIds, preparedBy: state.persona, generatedAt: effectiveAt },
        state,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, type, projectParam, decisionParam, scenarioKey, effectiveAt],
  );

  // Log one activity entry per generated report (each distinct configuration or explicit regenerate).
  const lastLogged = useRef<string | null>(null);
  const logKey = `${configKey}|${stamp.at}`;
  useEffect(() => {
    if (stamp.key !== configKey) return;
    if (lastLogged.current === logKey) return;
    lastLogged.current = logKey;
    let subject = '';
    if (type === 'project-brief') {
      const p = state.projects.find((x) => x.id === (projectParam ?? state.projects[0]?.id));
      subject = p ? ` · ${p.name}` : '';
    } else if (type === 'decision-review') {
      const d = state.decisions.find((x) => x.id === (decisionParam ?? state.decisions[0]?.id));
      subject = d ? ` · ${d.title}` : '';
    } else if (type === 'scenario-comparison') {
      subject = ` · ${(scenarioIds ?? state.compareIds).length} scenarios`;
    }
    const meta = getMeta();
    const activity = makeActivity(meta, state.activities, {
      type: 'report.generated',
      entityType: 'report',
      entityId: doc.reference,
      entityLabel: doc.name,
      summary: `Generated “${doc.name}” (${doc.reference})${subject}`,
    });
    dispatch({ type: 'report/generated', activity });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logKey, stamp.key, configKey]);

  const setParam = useCallback(
    (key: string, value: string | null) => {
      const next = new URLSearchParams(searchParams);
      if (value) next.set(key, value);
      else next.delete(key);
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const selectType = (next: ReportType) => {
    // Keep only the type so context selectors return to their defaults for the new report.
    const params = new URLSearchParams();
    params.set('type', next);
    if (next === 'project-brief' && projectParam) params.set('project', projectParam);
    if (next === 'decision-review' && decisionParam) params.set('decision', decisionParam);
    setSearchParams(params, { replace: true });
  };

  const activeScenarioIds = scenarioIds ?? state.compareIds;
  const toggleScenario = (id: string) => {
    let next: string[];
    if (activeScenarioIds.includes(id)) {
      if (activeScenarioIds.length <= 2) {
        toast('Select at least two scenarios to compare in a report.', 'warning');
        return;
      }
      next = activeScenarioIds.filter((x) => x !== id);
    } else {
      if (activeScenarioIds.length >= 4) {
        toast('A comparison report includes up to four scenarios. Deselect one first.', 'warning');
        return;
      }
      next = [...activeScenarioIds, id];
    }
    setParam('ids', next.join(','));
  };

  const regenerate = () => {
    setStamp({ key: configKey, at: new Date().toISOString() });
    toast('Report regenerated with fresh model outputs.', 'info');
  };

  const exportJson = () => {
    const filename = `edi-${type}-${effectiveAt.slice(0, 10)}.json`;
    downloadTextFile(filename, JSON.stringify(doc.json, null, 2), 'application/json');
    toast(`Exported ${filename}.`, 'success');
  };

  const exportCsv = () => {
    downloadTextFile(doc.csv.filename, doc.csv.content, 'text/csv');
    toast(`Exported ${doc.csv.filename}.`, 'success');
  };

  return (
    <div className="space-y-4">
      <header className="no-print flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1">
          <p className="kicker">Reports &amp; briefings</p>
          <h1 className="mt-1 text-[22px] font-semibold tracking-tight text-ink">Reports</h1>
          <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-muted">
            Six report types that keep verified public BP disclosures, published strategy targets and explicitly labeled demonstration data in separate sections. Each report states its data classes, sources and limitations, prints as a clean document and exports real JSON and CSV files.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" icon={<RefreshCw size={13} />} onClick={regenerate} title="Rebuild this report with a fresh timestamp">
            Regenerate
          </Button>
          <Button variant="secondary" size="sm" icon={<FileJson size={13} />} onClick={exportJson}>
            Export JSON
          </Button>
          <Button variant="secondary" size="sm" icon={<Download size={13} />} onClick={exportCsv}>
            Export CSV
          </Button>
          <Button variant="primary" size="sm" icon={<Printer size={13} />} onClick={() => window.print()}>
            Print / Save PDF
          </Button>
        </div>
      </header>

      <SectionCard
        className="no-print"
        title="Build a report"
        subtitle="Pick a report type and its context. The preview below updates immediately; printing hides these controls and lays out only the document."
        action={<Badge tone="muted">BUILDER · NOT PRINTED</Badge>}
      >
        <div role="radiogroup" aria-label="Report type" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {REPORT_TYPES.map((r) => {
            const active = r.type === type;
            return (
              <button
                key={r.type}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => selectType(r.type)}
                className={clsx(
                  'flex h-full flex-col rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime/60',
                  active ? 'border-lime/70 bg-lime/[0.08]' : 'border-line bg-panel2/40 hover:border-linestrong hover:bg-panel2',
                )}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                    <FileText size={13} className={active ? 'text-lime' : 'text-faint'} />
                    {r.name}
                  </span>
                  {active ? <Badge tone="lime">Selected</Badge> : null}
                </span>
                <span className="mt-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-faint">{r.badge}</span>
                <span className="mt-1 text-[12px] leading-relaxed text-muted">{r.description}</span>
              </button>
            );
          })}
        </div>

        {type === 'project-brief' ? (
          <div className="mt-3 max-w-md">
            <label htmlFor="report-project" className="label">
              Project
            </label>
            <select
              id="report-project"
              className="input"
              value={projectParam ?? state.projects[0]?.id ?? ''}
              onChange={(e) => setParam('project', e.target.value)}
            >
              {state.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id.toUpperCase()} · {p.name} ({p.status})
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {type === 'decision-review' ? (
          <div className="mt-3 max-w-xl">
            <label htmlFor="report-decision" className="label">
              Decision
            </label>
            <select
              id="report-decision"
              className="input"
              value={decisionParam ?? state.decisions[0]?.id ?? ''}
              onChange={(e) => setParam('decision', e.target.value)}
            >
              {state.decisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.id.toUpperCase()} · {d.title} ({d.status})
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {type === 'scenario-comparison' ? (
          <fieldset className="mt-3">
            <legend className="label">Scenarios to compare (2–4 selected)</legend>
            <div className="mt-1 grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
              {state.scenarios.map((s) => {
                const checked = activeScenarioIds.includes(s.id);
                return (
                  <label
                    key={s.id}
                    htmlFor={`report-sc-${s.id}`}
                    className={clsx(
                      'flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 text-[12px] transition-colors',
                      checked ? 'border-lime/50 bg-lime/[0.07]' : 'border-line bg-panel2/30 hover:border-linestrong',
                    )}
                  >
                    <input
                      id={`report-sc-${s.id}`}
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleScenario(s.id)}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--c-lime)]"
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-ink">{s.name}</span>
                      <span className="block truncate text-[10.5px] text-faint">
                        {s.id.toUpperCase()} · {s.projectId.toUpperCase()} · {s.isDemoPreset ? 'Template preset' : 'User scenario'}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ) : null}
      </SectionCard>

      <article
        id="report-preview"
        className="print-page mx-auto w-full max-w-[940px] rounded-2xl border border-line bg-panel p-5 shadow-sm sm:p-7"
        aria-label={`${doc.name} preview`}
      >
        <ReportView doc={doc} />

        <footer className="mt-6 flex flex-col gap-1.5 border-t border-line pt-4 text-[11px] leading-relaxed text-faint sm:flex-row sm:items-start sm:justify-between">
          <span className="flex items-start gap-1.5">
            <Info size={12} className="mt-0.5 shrink-0" />
            <span>{REPORT_PRODUCT_NOTICE}</span>
          </span>
          <span className="tnum shrink-0">{doc.reference}</span>
        </footer>
      </article>
    </div>
  );
}

function ReportView({ doc }: { doc: ReportDoc }) {
  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="sky">{doc.badge}</Badge>
          <Badge tone="muted">{doc.reference}</Badge>
        </div>
        <div className="text-right text-[11px] leading-snug text-faint">
          <p className="tnum">Generated {fmtDateTime(doc.generatedAt)}</p>
          <p>
            Prepared by: <span className="text-muted">{doc.preparedByLabel}</span> · Independent prototype workspace
          </p>
        </div>
      </div>

      <h1 className="mt-3 text-[22px] font-semibold leading-tight tracking-tight text-ink sm:text-[26px]">{doc.title}</h1>
      <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{doc.subtitle}</p>

      <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber/30 bg-amber/[0.07] px-3 py-2 text-[11.5px] leading-relaxed text-ink/90">
        <ShieldCheck size={13} className="mt-0.5 shrink-0 text-amber" />
        <span>{doc.notice}</span>
      </div>

      {doc.kpis.length > 0 ? (
        <section className="print-break mt-5" aria-label="Key figures">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {doc.kpis.map((k) => (
              <div key={k.label} className="min-w-0 rounded-xl border border-line bg-panel2/50 p-3">
                <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">{k.label}</p>
                <p className="tnum mt-1 break-words text-[18px] font-semibold leading-tight text-ink">{k.value}</p>
                {k.note ? <p className="mt-1 text-[11px] leading-snug text-muted">{k.note}</p> : null}
                {k.provenance ? <p className="mt-1.5 text-[10px] font-semibold uppercase tracking-wide text-faint">{k.provenance}</p> : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {doc.sections.map((section) => (
        <section key={section.id} className="print-break mt-5">
          <h2 className="border-b border-line pb-1.5 text-[15px] font-semibold tracking-tight text-ink">{section.heading}</h2>
          {section.callout ? (
            <Callout tone={CALLOUT_TONE[section.callout.tone]} title={section.callout.title} className="mt-2.5">
              {section.callout.text}
            </Callout>
          ) : null}
          {section.paragraphs?.map((p, i) => (
            <p key={i} className="mt-2 text-[12.5px] leading-relaxed text-ink/90">
              {p}
            </p>
          ))}
          {section.bullets && section.bullets.length > 0 ? (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-[12.5px] leading-relaxed text-ink/90 marker:text-faint">
              {section.bullets.map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          ) : null}
          {section.tables?.map((t, i) => (
            <ReportTableView key={i} table={t} />
          ))}
        </section>
      ))}

      {doc.sources.length > 0 ? (
        <section className="print-break mt-5">
          <h2 className="border-b border-line pb-1.5 text-[15px] font-semibold tracking-tight text-ink">Sources</h2>
          <ul className="mt-2 space-y-1.5 text-[12px] leading-relaxed text-ink/90">
            {doc.sources.map((s) => (
              <li key={s.id} className="flex flex-col gap-0.5 sm:flex-row sm:gap-2">
                <span className="shrink-0 font-semibold text-ink">{s.name}</span>
                <span className="text-muted">
                  <span className="tnum">[{s.id}]</span> {s.detail}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="print-break mt-5">
        <h2 className="border-b border-line pb-1.5 text-[15px] font-semibold tracking-tight text-ink">Limitations and scope</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[12px] leading-relaxed text-ink/90 marker:text-faint">
          {doc.limitations.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      </section>

      {doc.csv.content ? (
        <p className="mt-4 flex items-start gap-1.5 text-[11px] leading-relaxed text-faint">
          <InfoTip content="The CSV export contains the underlying data table for this report type. The JSON export contains the full structured document: key figures, sections, tables, sources and limitations." />
          <span>
            Companion exports: <span className="tnum">{doc.csv.filename}</span> ({doc.csv.content.split('\n').length - 1} data rows) and a structured JSON document.
          </span>
        </p>
      ) : null}
    </div>
  );
}

function ReportTableView({ table }: { table: ReportTable }) {
  const wrap = (children: React.ReactNode) =>
    table.caption || table.note ? (
      <figure className="mt-3">
        {table.caption ? <figcaption className="mb-1.5 text-[11.5px] font-semibold text-muted">{table.caption}</figcaption> : null}
        {children}
        {table.note ? <p className="mt-1.5 text-[11px] leading-relaxed text-faint">{table.note}</p> : null}
      </figure>
    ) : (
      <div className="mt-3">{children}</div>
    );

  // Wide tables scroll on screen and wrap in print.
  return wrap(
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="table-base w-full min-w-[520px] text-left text-[12px]">
        <thead>
          <tr>
            {table.headers.map((h, i) => (
              <th key={i} scope="col" className="whitespace-nowrap px-2.5 py-2 text-[10.5px] font-semibold uppercase tracking-wide text-faint">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, ri) => (
            <tr key={ri} className="border-t border-line align-top">
              {row.map((cell, ci) => (
                <td key={ci} className={clsx('px-2.5 py-1.5 leading-snug', ci === 0 ? 'font-medium text-ink' : 'text-muted', 'tnum')}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>,
  );
}
