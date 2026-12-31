import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, ClipboardList, Info, Plus, ShieldAlert } from 'lucide-react';
import { useApp } from '@/store/AppStore';
import { Badge, Button, Callout, DecisionStatusBadge, EmptyState, Field, Modal } from '@/components/ui';
import { SectionCard } from '@/components/SectionCard';
import { makeNewDecision } from '@/store/factories';
import { priorityDecisions } from '@/domain/portfolio';
import { PRIORITY_PRESETS } from '@/domain/scoring';
import { fmtRelativeTime } from '@/domain/format';
import { DECISION_STATUSES, type Decision, type DecisionStatus, type PriorityMode } from '@/types/models';

const STATUS_ORDER: DecisionStatus[] = ['Draft', 'In review', 'Changes requested', 'Approved for further assessment', 'Archived'];

const STATUS_HELP: Record<DecisionStatus, string> = {
  Draft: 'Being prepared. Submit it for review when the scenario set and weighting are ready.',
  'In review': 'Under review. An approver can approve it for further assessment or request changes.',
  'Changes requested': 'The reviewer asked for changes. Update the linked scenarios or weighting and resubmit.',
  'Approved for further assessment': 'Assessment recorded. This is not a capital approval, a financial commitment, or a BP investment decision.',
  Archived: 'Closed and kept for the record. Reopen as a draft to continue working on it.',
};

const MODES: PriorityMode[] = ['financial', 'emissions', 'capital-efficiency', 'balanced'];

const WEIGHT_LABELS = { financial: 'Financial value', emissions: 'Lower emissions', capitalEfficiency: 'Capital efficiency' } as const;

export default function DecisionStudio() {
  const { state, dispatch, getMeta, toast } = useApp();
  const navigate = useNavigate();
  const [statusFilter, setStatusFilter] = useState<'all' | DecisionStatus>('all');
  const [sortBy, setSortBy] = useState<'priority' | 'updated' | 'title'>('priority');
  const [query, setQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const priority = useMemo(() => priorityDecisions(state.decisions, state.scenarios, state.projects), [state.decisions, state.scenarios, state.projects]);
  const scoreById = useMemo(() => Object.fromEntries(priority.map((p) => [p.decision.id, p])), [priority]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: state.decisions.length };
    for (const s of DECISION_STATUSES) c[s] = state.decisions.filter((d) => d.status === s).length;
    return c;
  }, [state.decisions]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = state.decisions.filter((d) => (statusFilter === 'all' ? true : d.status === statusFilter));
    if (q) {
      list = list.filter((d) => `${d.id} ${d.title} ${d.businessQuestion} ${d.status}`.toLowerCase().includes(q));
    }
    const sorted = [...list];
    if (sortBy === 'priority') {
      sorted.sort((a, b) => {
        const pa = scoreById[a.id];
        const pb = scoreById[b.id];
        if (pa && pb) return pb.score - pa.score || b.updatedAt.localeCompare(a.updatedAt);
        if (pa) return -1;
        if (pb) return 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
    } else if (sortBy === 'updated') {
      sorted.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    } else {
      sorted.sort((a, b) => a.title.localeCompare(b.title));
    }
    return sorted;
  }, [state.decisions, statusFilter, query, sortBy, scoreById]);

  const activeCount = state.decisions.filter((d) => d.status !== 'Archived').length;

  return (
    <div className="space-y-4">
      <section className="card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="kicker">DECISION STUDIO</p>
            <h1 className="mt-1 text-[22px] font-semibold tracking-tight text-ink">Decision Studio</h1>
            <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-muted">
              Track assessment questions from draft to review outcome. Each decision links a business question to projects and scenarios, records a model-based recommendation with
              reversal conditions, and logs every action with a timestamp and persona.
            </p>
          </div>
          <Button variant="primary" icon={<Plus size={15} />} onClick={() => setCreateOpen(true)}>
            New decision
          </Button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          <div className="rounded-lg bg-panel3/60 px-3 py-2">
            <p className="text-[10.5px] uppercase tracking-wide text-faint">All decisions</p>
            <p className="tnum mt-0.5 text-[17px] font-semibold text-ink">{state.decisions.length}</p>
          </div>
          {STATUS_ORDER.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(statusFilter === s ? 'all' : s)}
              className={`rounded-lg border px-3 py-2 text-left transition-colors ${statusFilter === s ? 'border-lime/50 bg-lime/[0.07]' : 'border-line bg-panel3/40 hover:border-linestrong'}`}
              aria-pressed={statusFilter === s}
            >
              <p className="truncate text-[10.5px] uppercase tracking-wide text-faint" title={s}>
                {s}
              </p>
              <p className="tnum mt-0.5 text-[17px] font-semibold text-ink">{counts[s] ?? 0}</p>
            </button>
          ))}
        </div>
        <div className="mt-3">
          <Callout tone="sky" icon={<ShieldAlert size={16} />} title="What a status here means — and does not mean">
            <p className="text-[12px] leading-relaxed">
              Decision Studio records an internal assessment workflow inside this prototype. “Approved for further assessment” means the assessment is ready to progress to deeper study; it
              never approves capital, creates a financial commitment, or represents a BP investment decision. {activeCount} of {state.decisions.length} decisions are currently active.
            </p>
          </Callout>
        </div>
      </section>

      <SectionCard
        title="Decision register"
        subtitle="Ordered by priority score (status urgency, modeled NPV at stake and scenario spread) unless you choose another order."
        action={<Badge tone="sky">MODEL-GENERATED RECOMMENDATIONS</Badge>}
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              aria-pressed={statusFilter === 'all'}
              className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${statusFilter === 'all' ? 'border-lime/60 bg-lime/10 text-lime' : 'border-line text-muted hover:border-linestrong hover:text-ink'}`}
            >
              All <span className="tnum">({counts.all})</span>
            </button>
            {DECISION_STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(statusFilter === s ? 'all' : s)}
                aria-pressed={statusFilter === s}
                className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${statusFilter === s ? 'border-lime/60 bg-lime/10 text-lime' : 'border-line text-muted hover:border-linestrong hover:text-ink'}`}
              >
                {s} <span className="tnum">({counts[s] ?? 0})</span>
              </button>
            ))}
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <label htmlFor="decision-search" className="sr-only">
              Search decisions
            </label>
            <input id="decision-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search decisions…" className="input h-8 w-[190px] !py-0 text-[12px]" />
            <label htmlFor="decision-sort" className="sr-only">
              Sort decisions
            </label>
            <select id="decision-sort" value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} className="input h-8 w-[160px] !py-0 text-[12px]">
              <option value="priority">Sort: priority score</option>
              <option value="updated">Sort: last updated</option>
              <option value="title">Sort: title A–Z</option>
            </select>
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              icon={<ClipboardList size={22} />}
              title="No decisions match these filters"
              body="Clear the search or status filter, or create a new decision linking at least one scenario."
              action={
                <Button variant="secondary" size="sm" onClick={() => { setQuery(''); setStatusFilter('all'); }}>
                  Clear filters
                </Button>
              }
            />
          </div>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th scope="col" className="w-[84px]">Priority</th>
                  <th scope="col">Decision</th>
                  <th scope="col">Status</th>
                  <th scope="col">Linked</th>
                  <th scope="col">Recommended option</th>
                  <th scope="col" className="text-right">Top score</th>
                  <th scope="col">Updated</th>
                  <th scope="col" className="text-right"><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <DecisionRow key={d.id} decision={d} score={scoreById[d.id]?.score ?? null} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-[11px] leading-snug text-faint">
          Priority score = 45% status urgency + 33% modeled NPV at stake + 22% scenario spread, normalised across active decisions. It is a triage aid for this prototype, not a BP
          prioritisation method.
        </p>
      </SectionCard>

      <CreateDecisionModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={(input) => {
          try {
            const { decision, activity } = makeNewDecision(getMeta(), state.decisions, state.activities, state.scenarios, state.projects, input);
            dispatch({ type: 'decision/create', decision, activity });
            setCreateOpen(false);
            toast(`Decision ${decision.id.toUpperCase()} created as a draft`, 'success');
            navigate(`/decisions/${decision.id}`);
          } catch (err) {
            toast(err instanceof Error ? err.message : 'Could not create the decision', 'error');
          }
        }}
      />
    </div>
  );
}

function DecisionRow({ decision: d, score }: { decision: Decision; score: number | null }) {
  const { state } = useApp();
  const scenarios = d.scenarioIds.map((sid) => state.scenarios.find((s) => s.id === sid)).filter((s): s is NonNullable<typeof s> => Boolean(s));
  const projects = d.projectIds.map((pid) => state.projects.find((p) => p.id === pid)).filter((p): p is NonNullable<typeof p> => Boolean(p));
  const preferred = d.recommendation.preferredScenarioId ? scenarios.find((s) => s.id === d.recommendation.preferredScenarioId) : null;
  const topRank = d.recommendation.ranking[0];
  return (
    <tr className="cursor-pointer">
      <td>
        {score === null ? (
          <Badge tone="muted">ARCHIVED</Badge>
        ) : (
          <span className={`tnum inline-flex min-w-[46px] justify-center rounded-md px-1.5 py-0.5 text-[12px] font-semibold ${score >= 70 ? 'bg-lime/15 text-lime' : score >= 45 ? 'bg-sky/15 text-sky' : 'bg-panel3 text-muted'}`} title="Priority score out of 100">
            {score}
          </span>
        )}
      </td>
      <td className="max-w-[320px]">
        <Link to={`/decisions/${d.id}`} className="block truncate font-medium text-ink hover:text-lime" onClick={(e) => e.stopPropagation()}>
          {d.title}
        </Link>
        <span className="mt-0.5 block truncate text-[11px] text-faint" title={d.businessQuestion}>
          {d.id.toUpperCase()} · {d.businessQuestion}
        </span>
      </td>
      <td>
        <DecisionStatusBadge status={d.status} />
      </td>
      <td className="text-[12px] text-muted">
        <span className="block">{projects.length} project{projects.length === 1 ? '' : 's'}</span>
        <span className="block text-[11px] text-faint">{scenarios.length} scenario{scenarios.length === 1 ? '' : 's'}</span>
      </td>
      <td className="text-[12px]">
        {preferred ? (
          <span className="block max-w-[200px] truncate font-medium text-ink" title={preferred.name}>
            {preferred.name}
          </span>
        ) : (
          <span className="text-faint">No linked scenarios</span>
        )}
        <span className="block text-[11px] text-faint">{PRIORITY_PRESETS[d.priorityMode].label} weighting</span>
      </td>
      <td className="tnum text-right text-[12px] text-muted">
        {topRank ? `${Math.round(topRank.score)}/100` : '—'}
      </td>
      <td className="whitespace-nowrap text-[12px] text-muted">{fmtRelativeTime(d.updatedAt)}</td>
      <td className="text-right">
        <Link to={`/decisions/${d.id}`} className="inline-flex items-center gap-1 text-[11.5px] font-medium text-sky hover:underline" onClick={(e) => e.stopPropagation()}>
          Open <ArrowRight size={12} />
        </Link>
      </td>
    </tr>
  );
}

interface CreateInput {
  title: string;
  businessQuestion: string;
  projectIds: string[];
  scenarioIds: string[];
  priorityMode: PriorityMode;
}

function CreateDecisionModal({ open, onClose, onCreate }: { open: boolean; onClose: () => void; onCreate: (input: CreateInput) => void }) {
  const { state } = useApp();
  const [title, setTitle] = useState('');
  const [question, setQuestion] = useState('');
  const [scenarioIds, setScenarioIds] = useState<string[]>([]);
  const [mode, setMode] = useState<PriorityMode>('financial');
  const [touched, setTouched] = useState(false);

  function reset() {
    setTitle('');
    setQuestion('');
    setScenarioIds([]);
    setMode('financial');
    setTouched(false);
  }

  const titleError = title.trim().length < 4 ? 'Title must be at least 4 characters.' : null;
  const questionError = question.trim().length < 10 ? 'Describe the business question in at least 10 characters.' : null;
  const scenarioError = scenarioIds.length === 0 ? 'Link at least one scenario.' : null;
  const hasErrors = Boolean(titleError || questionError || scenarioError);

  const grouped = useMemo(() => {
    return state.projects
      .map((p) => ({ project: p, scenarios: state.scenarios.filter((s) => s.projectId === p.id) }))
      .filter((g) => g.scenarios.length > 0);
  }, [state.projects, state.scenarios]);

  function toggleScenario(id: string) {
    setScenarioIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (hasErrors) return;
    const projectIds = Array.from(new Set(scenarioIds.map((sid) => state.scenarios.find((s) => s.id === sid)?.projectId).filter((x): x is string => Boolean(x))));
    onCreate({ title: title.trim(), businessQuestion: question.trim(), projectIds, scenarioIds, priorityMode: mode });
    reset();
  }

  return (
    <Modal
      open={open}
      onClose={() => { onClose(); reset(); }}
      title="New decision"
      description="Frame a decision question, link the scenarios that inform it and choose a starting priority weighting. The decision is created as a Draft."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={() => { onClose(); reset(); }}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="decision-form" icon={<CheckCircle2 size={15} />}>
            Create draft decision
          </Button>
        </>
      }
    >
      <form id="decision-form" onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Decision title" htmlFor="nd-title" error={touched && titleError ? titleError : undefined}>
          <input
            id="nd-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Europe solar pipeline — advance phase 2?"
            className={`input ${touched && titleError ? '!border-rose' : ''}`}
            maxLength={120}
            aria-invalid={touched && Boolean(titleError)}
          />
        </Field>
        <Field label="Business question" htmlFor="nd-question" error={touched && questionError ? questionError : undefined} hint="What should the assessment answer? Keep it neutral and specific.">
          <textarea
            id="nd-question"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            rows={2}
            placeholder="Which scenario best balances modeled value, capital efficiency and operational emissions within the region?"
            className={`input resize-y ${touched && questionError ? '!border-rose' : ''}`}
            maxLength={400}
            aria-invalid={touched && Boolean(questionError)}
          />
        </Field>

        <div>
          <div className="flex items-baseline justify-between gap-2">
            <p className="label mb-0">Linked scenarios</p>
            <span className="text-[11px] text-faint">{scenarioIds.length} selected</span>
          </div>
          <p className="mt-0.5 text-[11px] text-faint">Projects are derived from the scenarios you link.</p>
          <div className={`mt-1.5 max-h-[220px] overflow-y-auto rounded-lg border p-2 ${touched && scenarioError ? 'border-rose' : 'border-line'}`}>
            {grouped.map((g) => (
              <div key={g.project.id} className="mb-2 last:mb-0">
                <p className="px-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-faint">
                  {g.project.name} · {g.project.region}
                </p>
                <div className="mt-1 grid gap-1 sm:grid-cols-2">
                  {g.scenarios.map((s) => {
                    const checked = scenarioIds.includes(s.id);
                    const cbId = `nd-sc-${s.id}`;
                    return (
                      <label
                        key={s.id}
                        htmlFor={cbId}
                        className={`flex cursor-pointer items-start gap-2 rounded-md border px-2 py-1.5 text-[12px] transition-colors ${checked ? 'border-lime/50 bg-lime/[0.07]' : 'border-transparent hover:bg-panel3/60'}`}
                      >
                        <input id={cbId} type="checkbox" checked={checked} onChange={() => toggleScenario(s.id)} className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--c-lime)]" />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-ink">{s.name}</span>
                          <span className="block truncate text-[10.5px] text-faint">
                            {s.id.toUpperCase()} · {s.isDemoPreset ? 'Template preset' : 'User scenario'}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          {touched && scenarioError ? <p className="mt-1 text-[11.5px] text-rose">{scenarioError}</p> : null}
        </div>

        <div>
          <p className="label mb-1.5">Starting priority weighting</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {MODES.map((m) => {
              const p = PRIORITY_PRESETS[m];
              const active = mode === m;
              return (
                <label
                  key={m}
                  className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 transition-colors ${active ? 'border-lime/50 bg-lime/[0.07]' : 'border-line hover:border-linestrong'}`}
                >
                  <input type="radio" name="nd-mode" value={m} checked={active} onChange={() => setMode(m)} className="mt-0.5 h-3.5 w-3.5 accent-[var(--c-lime)]" />
                  <span className="min-w-0">
                    <span className="block text-[12.5px] font-medium text-ink">{p.label}</span>
                    <span className="block text-[11px] leading-snug text-muted">{p.description}</span>
                    <span className="tnum mt-0.5 block text-[10.5px] text-faint">
                      {WEIGHT_LABELS.financial} {Math.round(p.weights.financial * 100)}% · {WEIGHT_LABELS.emissions} {Math.round(p.weights.emissions * 100)}% · {WEIGHT_LABELS.capitalEfficiency}{' '}
                      {Math.round(p.weights.capitalEfficiency * 100)}%
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          <p className="mt-1.5 flex items-start gap-1.5 text-[11px] text-faint">
            <Info size={12} className="mt-0.5 shrink-0" /> Priority weights are adjustable prototype inputs used to score scenarios. They are not BP objectives.
          </p>
        </div>
      </form>
    </Modal>
  );
}
