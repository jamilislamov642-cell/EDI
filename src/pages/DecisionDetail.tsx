import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  History,
  Info,
  MessageSquarePlus,
  Plus,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  Unlink,
  X,
} from 'lucide-react';
import { useApp } from '@/store/AppStore';
import { PERSONA_META } from '@/components/nav';
import { Badge, Button, Callout, DecisionStatusBadge, EmptyState, Meter, Modal } from '@/components/ui';
import { SectionCard } from '@/components/SectionCard';
import { makeActivity } from '@/store/factories';
import { refreshDecision } from '@/store/factories';
import { resultForScenario } from '@/domain/seed';
import { PRIORITY_PRESETS, buildRecommendation, normalizeWeights } from '@/domain/scoring';
import { decisionCsv, downloadTextFile } from '@/domain/export';
import { fmtDate, fmtDateTime, fmtEmissions, fmtNum, fmtRelativeTime, fmtUsdM } from '@/domain/format';
import type { Decision, DecisionStatus, PriorityMode, PriorityWeights, ReviewNote } from '@/types/models';

interface TransitionDef {
  next: DecisionStatus;
  label: string;
  type: 'decision.submitted' | 'decision.approved' | 'decision.changes_requested' | 'decision.archived' | 'decision.reviewed';
  verb: string;
  description: string;
  variant: 'primary' | 'secondary' | 'danger' | 'ghost';
  icon: 'send' | 'approve' | 'changes' | 'archive' | 'reopen';
  requireNote?: boolean;
  noteLabel?: string;
  notePlaceholder?: string;
}

const TRANSITIONS: Record<DecisionStatus, TransitionDef[]> = {
  Draft: [
    {
      next: 'In review',
      label: 'Submit for review',
      type: 'decision.submitted',
      verb: 'submitted for review',
      description: 'Moves this draft to In review so a reviewer can approve it for further assessment or request changes. The linked scenarios and current weighting are recorded with the submission.',
      variant: 'primary',
      icon: 'send',
      noteLabel: 'Submission note (optional)',
      notePlaceholder: 'What should the reviewer focus on?',
    },
  ],
  'In review': [
    {
      next: 'Approved for further assessment',
      label: 'Approve for further assessment',
      type: 'decision.approved',
      verb: 'approved for further assessment',
      description: 'Records that the assessment may progress to deeper study. This is not a capital approval, does not create a financial commitment and does not represent a BP investment decision.',
      variant: 'primary',
      icon: 'approve',
      noteLabel: 'Approval note (recommended)',
      notePlaceholder: 'Basis for approving further assessment, and any conditions',
    },
    {
      next: 'Changes requested',
      label: 'Request changes',
      type: 'decision.changes_requested',
      verb: 'changes requested',
      description: 'Sends the decision back for revision. A note explaining what needs to change is required.',
      variant: 'secondary',
      icon: 'changes',
      requireNote: true,
      noteLabel: 'What needs to change? (required)',
      notePlaceholder: 'e.g. Add a downside price scenario and re-check capital efficiency',
    },
    {
      next: 'Archived',
      label: 'Archive',
      type: 'decision.archived',
      verb: 'archived',
      description: 'Closes the decision and keeps it for the record. It can be reopened as a draft later.',
      variant: 'ghost',
      icon: 'archive',
      noteLabel: 'Reason for archiving (optional)',
    },
  ],
  'Changes requested': [
    {
      next: 'In review',
      label: 'Resubmit for review',
      type: 'decision.submitted',
      verb: 'resubmitted for review',
      description: 'Resubmits the revised decision for review with the current linked scenarios and weighting.',
      variant: 'primary',
      icon: 'send',
      noteLabel: 'What changed? (optional)',
      notePlaceholder: 'Summarise how the requested changes were addressed',
    },
    {
      next: 'Archived',
      label: 'Archive',
      type: 'decision.archived',
      verb: 'archived',
      description: 'Closes the decision and keeps it for the record. It can be reopened as a draft later.',
      variant: 'ghost',
      icon: 'archive',
      noteLabel: 'Reason for archiving (optional)',
    },
  ],
  'Approved for further assessment': [
    {
      next: 'Archived',
      label: 'Archive',
      type: 'decision.archived',
      verb: 'archived',
      description: 'Closes the decision and keeps it for the record. It can be reopened as a draft later.',
      variant: 'ghost',
      icon: 'archive',
      noteLabel: 'Reason for archiving (optional)',
    },
    {
      next: 'Draft',
      label: 'Reopen as draft',
      type: 'decision.reviewed',
      verb: 'reopened as a draft',
      description: 'Reopens the decision as a draft for further editing.',
      variant: 'secondary',
      icon: 'reopen',
      noteLabel: 'Why reopen? (optional)',
    },
  ],
  Archived: [
    {
      next: 'Draft',
      label: 'Reopen as draft',
      type: 'decision.reviewed',
      verb: 'reopened as a draft',
      description: 'Reopens the archived decision as a draft so it can be edited and resubmitted.',
      variant: 'secondary',
      icon: 'reopen',
      noteLabel: 'Why reopen? (optional)',
    },
  ],
};

const WEIGHT_FIELDS: Array<{ key: keyof PriorityWeights; label: string; hint: string }> = [
  { key: 'financial', label: 'Financial value', hint: 'Modeled NPV' },
  { key: 'emissions', label: 'Lower emissions', hint: 'Lower lifetime operational emissions' },
  { key: 'capitalEfficiency', label: 'Capital efficiency', hint: 'NPV per dollar of capital' },
];

const MODES: PriorityMode[] = ['financial', 'emissions', 'capital-efficiency', 'balanced'];

function nextNoteId(decision: Decision): string {
  const nums = decision.reviewNotes
    .map((n) => Number(n.id.split('-n').pop()))
    .filter((n) => Number.isFinite(n) && n > 0);
  return `${decision.id}-n${Math.max(0, decision.reviewNotes.length, ...nums) + 1}`;
}

function TransitionIcon({ icon }: { icon: TransitionDef['icon'] }) {
  if (icon === 'send') return <Send size={14} />;
  if (icon === 'approve') return <ThumbsUp size={14} />;
  if (icon === 'changes') return <ThumbsDown size={14} />;
  if (icon === 'archive') return <Archive size={14} />;
  return <RotateCcw size={14} />;
}

export default function DecisionDetail() {
  const { decisionId } = useParams<{ decisionId: string }>();
  const { state, dispatch, getMeta, toast } = useApp();
  const navigate = useNavigate();

  const decision = state.decisions.find((d) => d.id === decisionId);
  const nowIso = useMemo(() => new Date().toISOString(), []);

  const [weightEdit, setWeightEdit] = useState<{ decisionId: string; weights: PriorityWeights; mode: PriorityMode } | null>(null);
  const [noteText, setNoteText] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [addIds, setAddIds] = useState<string[]>([]);
  const [transition, setTransition] = useState<TransitionDef | null>(null);
  const [transitionNote, setTransitionNote] = useState('');
  const [transitionError, setTransitionError] = useState<string | null>(null);

  const custom = weightEdit && decision && weightEdit.decisionId === decision.id ? weightEdit : null;
  const weights: PriorityWeights = custom?.weights ?? decision?.priorityWeights ?? PRIORITY_PRESETS.financial.weights;
  const mode: PriorityMode = custom?.mode ?? decision?.priorityMode ?? 'financial';
  const dirtyWeights = Boolean(
    custom && decision && (custom.mode !== decision.priorityMode || WEIGHT_FIELDS.some((f) => Math.abs(custom.weights[f.key] - decision.priorityWeights[f.key]) > 1e-9)),
  );

  const linkedScenarios = useMemo(() => {
    if (!decision) return [];
    return decision.scenarioIds.map((sid) => state.scenarios.find((s) => s.id === sid)).filter((s): s is NonNullable<typeof s> => Boolean(s));
  }, [decision, state.scenarios]);

  const items = useMemo(
    () => linkedScenarios.map((s) => ({ scenarioId: s.id, name: s.name, result: resultForScenario(s, state.projects) })),
    [linkedScenarios, state.projects],
  );

  const detail = useMemo(
    () => buildRecommendation(items, weights, mode, nowIso, 'No scenarios linked. Add at least one scenario to generate a recommendation.'),
    [items, weights, mode, nowIso],
  );

  const history = useMemo(() => {
    if (!decision) return [];
    const set = new Set(decision.activityIds);
    return state.activities
      .filter((a) => set.has(a.id) || (a.entityType === 'decision' && a.entityId === decision.id))
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }, [decision, state.activities]);

  if (!decision) {
    return (
      <EmptyState
        icon={<Info size={22} />}
        title="Decision not found"
        body="This decision id does not exist in the current workspace. It may have been removed by a workspace reset."
        action={
          <Button variant="primary" onClick={() => navigate('/decisions')}>
            Back to Decision Studio
          </Button>
        }
      />
    );
  }

  const d = decision;
  const idLabel = d.id.toUpperCase();
  const transitions = TRANSITIONS[d.status];
  const projects = d.projectIds.map((pid) => state.projects.find((p) => p.id === pid)).filter((p): p is NonNullable<typeof p> => Boolean(p));
  const preferredRow = detail.comparison.rows.find((r) => r.isBestOverall);
  const presetWeights = PRIORITY_PRESETS[mode].weights;
  const isPreset = WEIGHT_FIELDS.every((f) => Math.abs(weights[f.key] - presetWeights[f.key]) < 1e-9);
  const norm = normalizeWeights(weights);
  const wTotal = WEIGHT_FIELDS.reduce((s, f) => s + Math.max(0, weights[f.key]), 0);
  const sortedNotes = [...d.reviewNotes].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const availableToAdd = state.scenarios.filter((s) => !d.scenarioIds.includes(s.id));

  function dispatchUpdate(next: Decision, summary: string, type: 'decision.note' | 'decision.reviewed' | 'decision.submitted' | 'decision.approved' | 'decision.changes_requested' | 'decision.archived') {
    const meta = getMeta();
    const activity = makeActivity(meta, state.activities, {
      type,
      entityType: 'decision',
      entityId: next.id,
      entityLabel: next.title,
      summary,
    });
    const updated: Decision = { ...next, activityIds: [...next.activityIds, activity.id], updatedAt: meta.nowIso };
    dispatch({ type: 'decision/update', decision: updated, activities: [activity] });
    return updated;
  }

  function setWeight(key: keyof PriorityWeights, value: number) {
    setWeightEdit({
      decisionId: d.id,
      weights: { ...weights, [key]: value },
      mode,
    });
  }

  function chooseMode(m: PriorityMode) {
    setWeightEdit({ decisionId: d.id, weights: { ...PRIORITY_PRESETS[m].weights }, mode: m });
  }

  function saveWeights() {
    const meta = getMeta();
    const fresh = refreshDecision({ ...d, priorityWeights: weights, priorityMode: mode }, state.scenarios, state.projects, meta.nowIso);
    const prefName = detail.comparison.rows.find((r) => r.isBestOverall)?.name;
    const summary = `Updated weighting (${PRIORITY_PRESETS[mode].label}${isPreset ? '' : ', custom'}: financial ${fmtNum(weights.financial, 0)}, emissions ${fmtNum(weights.emissions, 0)}, capital efficiency ${fmtNum(weights.capitalEfficiency, 0)}) → preferred option ${prefName ? `“${prefName}”` : 'n/a'}.`;
    dispatchUpdate(fresh, summary, 'decision.reviewed');
    setWeightEdit(null);
    toast('Weighting saved and recommendation recalculated', 'success');
  }

  function resetWeights() {
    setWeightEdit({ decisionId: d.id, weights: { ...d.priorityWeights }, mode: d.priorityMode });
  }

  function addNote() {
    const text = noteText.trim();
    if (text.length < 2) {
      toast('Write a note before adding it to the record', 'warning');
      return;
    }
    const meta = getMeta();
    const note: ReviewNote = { id: nextNoteId(d), author: meta.persona, timestamp: meta.nowIso, text };
    const next: Decision = { ...d, reviewNotes: [...d.reviewNotes, note] };
    dispatchUpdate(next, `${idLabel} note added by ${PERSONA_META[meta.persona].label}: ${text}`, 'decision.note');
    setNoteText('');
    toast('Note added to the review record', 'success');
  }

  function openTransition(t: TransitionDef) {
    setTransition(t);
    setTransitionNote('');
    setTransitionError(null);
  }

  function confirmTransition(e: React.FormEvent) {
    e.preventDefault();
    if (!transition) return;
    const note = transitionNote.trim();
    if (transition.requireNote && note.length < 4) {
      setTransitionError('Please describe what needs to change (at least 4 characters).');
      return;
    }
    const meta = getMeta();
    const personaLabel = PERSONA_META[meta.persona]?.label ?? meta.persona;
    const notes = note ? [...d.reviewNotes, { id: nextNoteId(d), author: meta.persona, timestamp: meta.nowIso, text: note } as ReviewNote] : d.reviewNotes;
    const fresh = refreshDecision({ ...d, reviewNotes: notes }, state.scenarios, state.projects, meta.nowIso);
    const withStatus: Decision = { ...fresh, status: transition.next, reviewNotes: notes };
    const summary = note
      ? `${idLabel} ${transition.verb} by ${personaLabel}: ${note}`
      : `${idLabel} ${transition.verb} by ${personaLabel}.`;
    dispatchUpdate(withStatus, summary, transition.type);
    toast(`${idLabel} moved to “${transition.next}”`, 'success');
    setTransition(null);
    setTransitionNote('');
    setTransitionError(null);
  }

  function unlinkScenario(scenarioId: string) {
    if (d.scenarioIds.length <= 1) {
      toast('A decision needs at least one linked scenario. Link another scenario before removing this one.', 'warning');
      return;
    }
    const nextIds = d.scenarioIds.filter((x) => x !== scenarioId);
    applyScenarioLink(nextIds, `Unlinked scenario “${state.scenarios.find((s) => s.id === scenarioId)?.name ?? scenarioId}” from ${idLabel}.`);
  }

  function applyScenarioLink(nextIds: string[], summary: string) {
    const meta = getMeta();
    const nextProjectIds = Array.from(new Set(nextIds.map((sid) => state.scenarios.find((s) => s.id === sid)?.projectId).filter((x): x is string => Boolean(x))));
    const fresh = refreshDecision({ ...d, scenarioIds: nextIds, projectIds: nextProjectIds.length ? nextProjectIds : d.projectIds }, state.scenarios, state.projects, meta.nowIso);
    dispatchUpdate(fresh, summary, 'decision.reviewed');
  }

  function confirmAddScenarios() {
    const added = addIds.filter((id) => !d.scenarioIds.includes(id));
    if (added.length === 0) {
      setAddOpen(false);
      return;
    }
    const names = added.map((id) => state.scenarios.find((s) => s.id === id)?.name ?? id);
    applyScenarioLink([...d.scenarioIds, ...added], `Linked ${added.length} scenario${added.length === 1 ? '' : 's'} to ${idLabel}: ${names.map((n) => `“${n}”`).join(', ')}.`);
    setAddOpen(false);
    setAddIds([]);
    toast(`${added.length} scenario${added.length === 1 ? '' : 's'} linked — recommendation recalculated`, 'success');
  }

  function exportCsv() {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(`edi-decision-${d.id}-${stamp}.csv`, decisionCsv(d, state.scenarios, state.projects), 'text/csv');
    toast('Decision CSV exported', 'success');
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <section className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link to="/decisions" className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted hover:text-ink">
            <ArrowLeft size={14} /> Decision Studio
          </Link>
          <Button variant="secondary" size="sm" icon={<Download size={14} />} onClick={exportCsv}>
            Export CSV
          </Button>
        </div>
        <div className="mt-2.5 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="kicker">
              {idLabel} · DECISION · DEMO WORKSPACE
            </p>
            <h1 className="mt-1 text-[22px] font-semibold leading-tight tracking-tight text-ink">{d.title}</h1>
            <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-muted">{d.businessQuestion}</p>
          </div>
          <div className="flex shrink-0 flex-col items-start gap-1.5 sm:items-end">
            <DecisionStatusBadge status={d.status} />
            <span className="text-[11px] text-faint">
              Created {fmtDate(d.createdAt)} · updated {fmtRelativeTime(d.updatedAt)}
            </span>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Badge tone="violet">DEMO DATA</Badge>
          <Badge tone="sky">MODEL-GENERATED RECOMMENDATION</Badge>
          {projects.map((p) => (
            <Link key={p.id} to={`/portfolio/${p.id}`} className="inline-flex items-center gap-1 rounded-md border border-line bg-panel3/60 px-2 py-0.5 text-[11px] font-medium text-ink transition-colors hover:border-linestrong">
              {p.name} <span className="text-faint">· {p.region}</span>
            </Link>
          ))}
        </div>
      </section>

      {/* Actions & status */}
      <section id="decision-actions" className="card p-4">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="section-title">Status and actions</h2>
              <DecisionStatusBadge status={d.status} />
            </div>
            <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{STATUS_DESCRIPTIONS[d.status]}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {transitions.map((t) => (
                <Button key={t.label} variant={t.variant} size="sm" icon={<TransitionIcon icon={t.icon} />} onClick={() => openTransition(t)}>
                  {t.label}
                </Button>
              ))}
            </div>
            <p className="mt-2.5 flex items-start gap-1.5 text-[11px] leading-snug text-faint">
              <Clock size={12} className="mt-0.5 shrink-0" />
              Acting as <span className="font-semibold text-muted">{PERSONA_META[state.persona]?.label ?? state.persona}</span>. Every action is recorded with this persona, a timestamp and an entry in the
              activity log. Switch persona in the sidebar to record an action as someone else.
            </p>
          </div>
          <div className="rounded-xl border border-line bg-panel3/40 p-3">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">
              <ShieldCheck size={12} /> Governance boundary
            </p>
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
              “Approved for further assessment” records that this assessment can progress to deeper study inside EDI. It never approves capital, creates a financial commitment, or represents a BP
              investment decision. No status on this page should be read as a real-world commitment.
            </p>
          </div>
        </div>
      </section>

      {/* Recommendation */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <SectionCard
          title="Recommendation"
          subtitle="Generated from the linked scenarios using the priority weights below. Reversal conditions show what would change the preferred option."
          action={<Badge tone="amber">MODEL OUTPUT</Badge>}
        >
          {items.length === 0 ? (
            <Callout tone="amber" icon={<Info size={16} />} title="No linked scenarios">
              <p className="text-[12.5px]">Link at least one scenario to generate a recommendation.</p>
            </Callout>
          ) : (
            <>
              <div className="rounded-xl border border-lime/35 bg-lime/[0.06] p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="kicker text-lime">PREFERRED SCENARIO · {PRIORITY_PRESETS[mode].label.toUpperCase()} WEIGHTING</p>
                    <h3 className="mt-1 text-[17px] font-semibold text-ink">{preferredRow?.name ?? '—'}</h3>
                    <p className="mt-1 max-w-xl text-[12.5px] leading-relaxed text-muted">{detail.reason}</p>
                  </div>
                  <div className="shrink-0 rounded-lg bg-panel px-3 py-2 text-right">
                    <p className="text-[10px] uppercase tracking-wide text-faint">Overall score</p>
                    <p className="tnum text-[20px] font-semibold text-lime">{preferredRow ? fmtNum(preferredRow.score, 1) : '—'}</p>
                    <p className="text-[10px] text-faint">out of 100</p>
                  </div>
                </div>
                {detail.comparison.tied ? (
                  <p className="mt-2 flex items-start gap-1.5 text-[11.5px] text-amber">
                    <AlertTriangle size={12} className="mt-0.5 shrink-0" /> Top scores are tied — treat the preferred scenario as indicative only.
                  </p>
                ) : null}
              </div>

              <div className="mt-3 space-y-2">
                {detail.comparison.rows.map((row) => (
                  <div key={row.scenarioId} className="rounded-lg border border-line bg-panel3/40 px-3 py-2">
                    <div className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="flex min-w-0 items-center gap-1.5 font-medium text-ink">
                        <span className="tnum text-faint">#{row.rank}</span>
                        <span className="truncate">{row.name}</span>
                        {row.isBestOverall ? <Badge tone="lime">PREFERRED</Badge> : null}
                      </span>
                      <span className="tnum shrink-0 font-semibold text-ink">{fmtNum(row.score, 1)}</span>
                    </div>
                    <div className="mt-1.5">
                      <Meter value={row.score / 100} tone={row.isBestOverall ? 'lime' : 'sky'} height={5} label={`${row.name} score`} />
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-3.5 grid gap-3 md:grid-cols-2">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">Supporting metrics</p>
                  <dl className="mt-1.5 space-y-1">
                    {detail.supportingMetrics.map((m, i) => (
                      <div key={i} className="flex items-baseline justify-between gap-2 text-[12px]">
                        <dt className="text-muted">{m.label}</dt>
                        <dd className="tnum text-right font-medium text-ink">{m.value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">What could reverse this recommendation</p>
                  <ul className="mt-1.5 space-y-1">
                    {detail.conditions.map((c, i) => (
                      <li key={i} className="flex items-start gap-1.5 text-[12px] leading-snug text-muted">
                        <AlertTriangle size={11} className="mt-[3px] shrink-0 text-amber" />
                        <span>{c}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {detail.comparison.notes.length > 0 ? (
                <ul className="mt-3 space-y-1 border-t border-line pt-2.5">
                  {detail.comparison.notes.map((n, i) => (
                    <li key={i} className="text-[11.5px] leading-snug text-faint">
                      {n}
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
          <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-snug text-faint">
            <Info size={12} className="mt-0.5 shrink-0" />
            Recommendations are model output from explicitly labeled synthetic demonstration scenarios. They are not BP analysis, forecasts or investment advice.
          </p>
        </SectionCard>

        {/* Weighting */}
        <SectionCard
          title="Priority weighting"
          subtitle="Adjust how the score trades off value, emissions and capital efficiency. Changes preview live and are only recorded when saved."
          action={dirtyWeights ? <Badge tone="amber">UNSAVED CHANGES</Badge> : <Badge tone="muted">SAVED</Badge>}
        >
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Priority preset">
            {MODES.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => chooseMode(m)}
                aria-pressed={mode === m && isPreset}
                title={PRIORITY_PRESETS[m].description}
                className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${mode === m && isPreset ? 'border-lime/60 bg-lime/10 text-lime' : 'border-line text-muted hover:border-linestrong hover:text-ink'}`}
              >
                {PRIORITY_PRESETS[m].label}
              </button>
            ))}
          </div>
          <div className="mt-3 space-y-2.5">
            {WEIGHT_FIELDS.map((f) => (
              <div key={f.key}>
                <div className="flex items-baseline justify-between text-[11.5px]">
                  <label htmlFor={`dw-${f.key}`} className="font-medium text-ink">
                    {f.label} <span className="font-normal text-faint">· {f.hint}</span>
                  </label>
                  <span className="tnum text-muted">
                    {fmtNum(Math.max(0, weights[f.key]), 0)} <span className="text-faint">→ {wTotal > 0 ? fmtNum(norm[f.key] * 100, 0) : 0}%</span>
                  </span>
                </div>
                <input
                  id={`dw-${f.key}`}
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.max(0, weights[f.key])}
                  onChange={(e) => setWeight(f.key, Number(e.target.value))}
                  className="mt-1 w-full accent-[var(--c-lime)]"
                />
              </div>
            ))}
          </div>
          {!isPreset ? (
            <p className="mt-2 flex items-start gap-1.5 text-[11.5px] leading-snug text-amber">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" /> Custom weights differ from the “{PRIORITY_PRESETS[mode].label}” preset. Slider values are normalised to 100% before scoring.
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" icon={<Save size={14} />} onClick={saveWeights} disabled={!dirtyWeights}>
              Save weighting
            </Button>
            <Button variant="ghost" size="sm" icon={<RotateCcw size={14} />} onClick={resetWeights} disabled={!custom}>
              Discard changes
            </Button>
          </div>
          {dirtyWeights ? (
            <p className="mt-2 text-[11.5px] leading-snug text-amber">
              Previewing unsaved weights. The recommendation and score shown on this page reflect the preview; the recorded recommendation updates when you save.
            </p>
          ) : (
            <p className="mt-2 text-[11.5px] leading-snug text-faint">
              Last recorded {fmtDateTime(d.recommendation.generatedAt)} with {PRIORITY_PRESETS[d.priorityMode].label} weighting. Weights are prototype inputs, not BP objectives.
            </p>
          )}
        </SectionCard>
      </div>

      {/* Linked scenarios */}
      <SectionCard
        title="Linked scenarios"
        subtitle="Scenarios informing this decision, ranked by the weighted score. Metrics are live model outputs; editing a scenario elsewhere refreshes them here."
        action={
          <Button variant="secondary" size="sm" icon={<Plus size={14} />} onClick={() => { setAddIds([]); setAddOpen(true); }} disabled={availableToAdd.length === 0}>
            Add scenarios
          </Button>
        }
        bodyClassName="-mx-4 -mb-4"
      >
        {detail.comparison.rows.length === 0 ? (
          <div className="px-4 pb-4 pt-1">
            <EmptyState
              icon={<Info size={20} />}
              title="No linked scenarios"
              body="Add at least one scenario to generate a recommendation."
              action={<Button variant="primary" size="sm" icon={<Plus size={14} />} onClick={() => setAddOpen(true)}>Add scenarios</Button>}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th scope="col">Scenario</th>
                  <th scope="col">Project</th>
                  <th scope="col" className="text-right">Modeled NPV</th>
                  <th scope="col" className="text-right">Capital req.</th>
                  <th scope="col" className="text-right">Capital efficiency</th>
                  <th scope="col" className="text-right">Lifetime emissions</th>
                  <th scope="col" className="text-right">Score</th>
                  <th scope="col" className="text-right"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {detail.comparison.rows.map((row) => {
                  const s = state.scenarios.find((x) => x.id === row.scenarioId);
                  const p = s ? state.projects.find((x) => x.id === s.projectId) : undefined;
                  return (
                    <tr key={row.scenarioId}>
                      <td className="max-w-[260px]">
                        <Link to={`/scenario-lab/${row.scenarioId}`} className="block truncate font-medium text-ink hover:text-lime" title={row.name}>
                          {row.name}
                        </Link>
                        <span className="mt-0.5 inline-flex flex-wrap items-center gap-1">
                          <span className="text-[10.5px] text-faint">{row.scenarioId.toUpperCase()}</span>
                          {row.isBestOverall ? <Badge tone="lime">PREFERRED</Badge> : null}
                          {row.best.financial ? <Badge tone="teal">TOP NPV</Badge> : null}
                          {row.best.emissions ? <Badge tone="teal">LOWEST EMISSIONS</Badge> : null}
                          {row.best.capitalEfficiency ? <Badge tone="teal">BEST CAP. EFF.</Badge> : null}
                        </span>
                      </td>
                      <td className="text-[12px] text-muted">
                        {p ? (
                          <Link to={`/portfolio/${p.id}`} className="hover:text-ink hover:underline">
                            {p.name}
                          </Link>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className={`tnum text-right ${row.npv < 0 ? 'text-amber' : ''}`}>{fmtUsdM(row.npv, { sign: true, digits: 1 })}</td>
                      <td className="tnum text-right">{fmtUsdM(row.capitalRequirement, { digits: 1 })}</td>
                      <td className="tnum text-right">{row.capitalEfficiency === null ? '—' : `${fmtNum(row.capitalEfficiency, 2)}×`}</td>
                      <td className="tnum text-right">{fmtEmissions(row.lifetimeEmissions, 2)}</td>
                      <td className="tnum text-right font-semibold text-ink">{fmtNum(row.score, 1)}</td>
                      <td className="text-right">
                        <button
                          type="button"
                          onClick={() => unlinkScenario(row.scenarioId)}
                          disabled={d.scenarioIds.length <= 1}
                          title={d.scenarioIds.length <= 1 ? 'A decision needs at least one linked scenario' : 'Unlink this scenario from the decision'}
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-muted transition-colors hover:bg-panel3 hover:text-rose disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Unlink size={12} /> Unlink
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {/* Notes and history */}
      <div className="grid gap-4 xl:grid-cols-2">
        <SectionCard
          title="Review notes"
          subtitle="A threaded record of the assessment conversation. Notes are attributed to the persona active when they were added."
          action={<Badge tone="muted">{d.reviewNotes.length} note{d.reviewNotes.length === 1 ? '' : 's'}</Badge>}
        >
          <div>
            <label htmlFor="decision-note" className="label">
              Add a note as {PERSONA_META[state.persona]?.shortLabel ?? state.persona}
            </label>
            <textarea
              id="decision-note"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              rows={2}
              placeholder="Record an observation, assumption check or follow-up…"
              className="input resize-y"
              maxLength={600}
            />
            <div className="mt-2 flex justify-end">
              <Button variant="primary" size="sm" icon={<MessageSquarePlus size={14} />} onClick={addNote} disabled={noteText.trim().length < 2}>
                Add note
              </Button>
            </div>
          </div>
          {sortedNotes.length === 0 ? (
            <p className="mt-3 text-[12px] text-faint">No review notes yet.</p>
          ) : (
            <ol className="mt-3 space-y-2.5">
              {sortedNotes.map((n) => (
                <li key={n.id} className="rounded-lg border border-line bg-panel3/40 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink">
                      <span className={`inline-block h-1.5 w-1.5 rounded-full ${n.author === 'executive' ? 'bg-lime' : n.author === 'analyst' ? 'bg-sky' : 'bg-teal'}`} />
                      {PERSONA_META[n.author]?.label ?? n.author}
                    </span>
                    <span className="text-[10.5px] text-faint" title={fmtDateTime(n.timestamp)}>
                      {fmtDateTime(n.timestamp)}
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-[12.5px] leading-relaxed text-muted">{n.text}</p>
                </li>
              ))}
            </ol>
          )}
        </SectionCard>

        <SectionCard
          title="Decision history"
          subtitle="Every created, reviewed, submitted, approved, changed, archived or noted event recorded against this decision."
          action={<Badge tone="sky"><History size={11} className="mr-1 inline" />{history.length} event{history.length === 1 ? '' : 's'}</Badge>}
        >
          {history.length === 0 ? (
            <p className="text-[12px] text-faint">No activity recorded yet.</p>
          ) : (
            <ol className="relative space-y-2.5 border-l border-line pl-3.5">
              {history.map((a) => (
                <li key={a.id} className="relative">
                  <span className="absolute -left-[19px] top-1.5 h-2 w-2 rounded-full border-2 border-panel bg-sky" />
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <Badge tone={activityTone(a.type)}>{ACTIVITY_LABEL[a.type] ?? a.type}</Badge>
                    <span className="text-[10.5px] text-faint" title={fmtDateTime(a.timestamp)}>
                      {PERSONA_META[a.persona]?.shortLabel ?? a.persona} · {fmtDateTime(a.timestamp)}
                    </span>
                  </div>
                  <p className="mt-1 text-[12px] leading-relaxed text-muted">{a.summary}</p>
                </li>
              ))}
            </ol>
          )}
        </SectionCard>
      </div>

      <p className="px-1 text-[11px] leading-snug text-faint">
        Decision records are stored only in this browser workspace (localStorage) and can be cleared with a workspace reset. They are part of an independent prototype using synthetic
        demonstration data and do not represent BP decisions, approvals or commitments.
      </p>

      {/* Transition modal */}
      <Modal
        open={transition !== null}
        onClose={() => { setTransition(null); setTransitionError(null); }}
        title={transition ? `${transition.label}: “${d.title}”` : ''}
        description={transition?.description}
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={() => { setTransition(null); setTransitionError(null); }}>
              Cancel
            </Button>
            <Button variant={transition?.icon === 'archive' ? 'danger' : 'primary'} type="submit" form="transition-form">
              {transition ? `${transition.label}` : 'Confirm'}
            </Button>
          </>
        }
      >
        {transition ? (
          <form id="transition-form" onSubmit={confirmTransition} className="space-y-3" noValidate>
            <div className="flex items-center gap-2 rounded-lg border border-line bg-panel3/50 p-2.5 text-[12px]">
              <DecisionStatusBadge status={d.status} />
              <span className="text-faint">→</span>
              <DecisionStatusBadge status={transition.next} />
              <span className="ml-auto text-[11px] text-faint">as {PERSONA_META[state.persona]?.label ?? state.persona}</span>
            </div>
            <div>
              <label htmlFor="transition-note" className="label">
                {transition.noteLabel ?? 'Note (optional)'}
              </label>
              <textarea
                id="transition-note"
                value={transitionNote}
                onChange={(e) => { setTransitionNote(e.target.value); if (transitionError) setTransitionError(null); }}
                rows={3}
                placeholder={transition.notePlaceholder ?? 'Add context for the record…'}
                className={`input resize-y ${transitionError ? '!border-rose' : ''}`}
                maxLength={600}
                aria-invalid={Boolean(transitionError)}
                aria-describedby={transitionError ? 'transition-note-err' : undefined}
                autoFocus
              />
              {transitionError ? (
                <p id="transition-note-err" className="mt-1 text-[11.5px] text-rose">
                  {transitionError}
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-faint">The note is added to the review record and the activity log together with your persona and a timestamp.</p>
              )}
            </div>
            {transition.next === 'Approved for further assessment' ? (
              <Callout tone="sky" icon={<CheckCircle2 size={15} />} title="Approval is limited to further assessment">
                <p className="text-[12px] leading-relaxed">
                  This records that the assessment may progress to deeper study. It does not approve capital, create a financial commitment or represent a BP investment decision.
                </p>
              </Callout>
            ) : null}
            {transition.next === 'Archived' ? (
              <p className="flex items-start gap-1.5 text-[11.5px] leading-snug text-muted">
                <Archive size={12} className="mt-0.5 shrink-0" /> Archived decisions leave the priority list but stay in the register and can be reopened as a draft.
              </p>
            ) : null}
          </form>
        ) : null}
      </Modal>

      {/* Add scenarios modal */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add scenarios to this decision"
        description="Link additional scenarios. The recommendation and scores recalculate immediately and the change is logged."
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" icon={<Plus size={14} />} onClick={confirmAddScenarios} disabled={addIds.length === 0}>
              Link {addIds.length} scenario{addIds.length === 1 ? '' : 's'}
            </Button>
          </>
        }
      >
        {availableToAdd.length === 0 ? (
          <p className="text-[12.5px] text-muted">Every scenario in the workspace is already linked to this decision.</p>
        ) : (
          <div className="max-h-[300px] space-y-1 overflow-y-auto pr-1">
            {availableToAdd.map((s) => {
              const p = state.projects.find((x) => x.id === s.projectId);
              const checked = addIds.includes(s.id);
              const cbId = `add-sc-${s.id}`;
              return (
                <label
                  key={s.id}
                  htmlFor={cbId}
                  className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 text-[12px] transition-colors ${checked ? 'border-lime/50 bg-lime/[0.07]' : 'border-line hover:border-linestrong'}`}
                >
                  <input
                    id={cbId}
                    type="checkbox"
                    checked={checked}
                    onChange={() => setAddIds((prev) => (prev.includes(s.id) ? prev.filter((x) => x !== s.id) : [...prev, s.id]))}
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--c-lime)]"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-ink">{s.name}</span>
                    <span className="block truncate text-[10.5px] text-faint">
                      {s.id.toUpperCase()} · {p?.name ?? 'Unknown project'} · {s.isDemoPreset ? 'Template preset' : 'User scenario'}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        )}
        <div className="mt-2 flex items-center justify-between text-[11px] text-faint">
          <span>{addIds.length} selected</span>
          {addIds.length > 0 ? (
            <button type="button" onClick={() => setAddIds([])} className="inline-flex items-center gap-1 font-medium text-sky hover:underline">
              <X size={11} /> Clear selection
            </button>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}

const STATUS_DESCRIPTIONS: Record<DecisionStatus, string> = {
  Draft: 'This decision is a draft. Submit it for review when the linked scenarios and weighting are ready for a reviewer.',
  'In review': 'This decision is in review. Approve it for further assessment, request changes, or archive it.',
  'Changes requested': 'A reviewer asked for changes. Revise the linked scenarios or weighting, then resubmit for review or archive it.',
  'Approved for further assessment':
    'This assessment was approved for further study. That is not a capital approval or a financial commitment. You can reopen it as a draft or archive it.',
  Archived: 'This decision is archived and kept for the record. Reopen it as a draft to continue working on it.',
};

const ACTIVITY_LABEL: Record<string, string> = {
  'decision.created': 'Created',
  'decision.submitted': 'Submitted',
  'decision.reviewed': 'Reviewed',
  'decision.approved': 'Approved for further assessment',
  'decision.changes_requested': 'Changes requested',
  'decision.archived': 'Archived',
  'decision.note': 'Note',
};

function activityTone(type: string): 'sky' | 'amber' | 'teal' | 'lime' | 'rose' | 'muted' {
  switch (type) {
    case 'decision.approved':
      return 'teal';
    case 'decision.changes_requested':
      return 'rose';
    case 'decision.submitted':
      return 'sky';
    case 'decision.archived':
      return 'muted';
    case 'decision.created':
      return 'lime';
    default:
      return 'amber';
  }
}
