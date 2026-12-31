import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Calculator, CheckCircle2, CircleDashed, Info, RotateCcw, ShieldCheck, SlidersHorizontal, Target } from 'lucide-react';
import { useApp } from '@/store/AppStore';
import { Badge, Button, Callout, InfoTip, Meter, ProvenanceBadge } from '@/components/ui';
import { SectionCard } from '@/components/SectionCard';
import { STRATEGY_SUMMARY, buildStrategyTargets } from '@/domain/strategyTargets';
import { DEFAULT_STRATEGY_WEIGHTS, assessStrategy, type StrategyCandidate } from '@/domain/scoring';
import { resultForScenario } from '@/domain/seed';
import { fmtNum, fmtUsdM } from '@/domain/format';
import { STRATEGY_DIMENSIONS, type StrategyWeights } from '@/types/models';

export default function StrategyIntelligence() {
  const { state, openEvidence } = useApp();
  const targets = useMemo(() => buildStrategyTargets(state.facts), [state.facts]);

  const [weights, setWeights] = useState<StrategyWeights>({ ...DEFAULT_STRATEGY_WEIGHTS });
  const [decisionId, setDecisionId] = useState<string>(() => state.decisions.find((d) => d.status !== 'Archived')?.id ?? state.decisions[0]?.id ?? '');
  const decision = state.decisions.find((d) => d.id === decisionId) ?? state.decisions[0];
  const totalWeight = STRATEGY_DIMENSIONS.reduce((s, d) => s + Math.max(0, weights[d.id]), 0) || 1;

  const candidates = useMemo<StrategyCandidate[]>(() => {
    if (!decision) return [];
    return decision.scenarioIds
      .map((sid) => state.scenarios.find((s) => s.id === sid))
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .map((s) => {
        const project = state.projects.find((p) => p.id === s.projectId);
        return {
          id: s.id,
          name: s.name,
          assumptions: s.assumptions,
          result: resultForScenario(s, state.projects),
          assetClass: project?.assetType ?? 'Energy infrastructure',
        };
      });
  }, [decision, state.scenarios, state.projects]);

  const assessment = useMemo(() => assessStrategy(candidates, weights).sort((a, b) => b.weightedScore - a.weightedScore), [candidates, weights]);

  const roaceFact = state.facts.find((f) => f.metricId === 'roace' && f.periodLabel === 'FY 2025');
  const roaceBaseline = state.facts.find((f) => f.metricId === 'baseline_roace_broader_2025');
  const roaceTarget = state.facts.find((f) => f.metricId === 'target_roace_2030');

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="kicker flex flex-wrap items-center gap-2">
              Strategy and Outlook Update · 15 Dec 2026 <ProvenanceBadge kind="verified-fact" /> <ProvenanceBadge kind="public-guidance" />
            </p>
            <h2 className="mt-1 text-[20px] font-semibold tracking-tight text-ink">BP strategy, targets and decision alignment</h2>
            <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-muted">
              Published strategy pillars, plan assumptions, measure changes and targets are reproduced from the verified public snapshot with their dates and baselines. The
              decision-alignment view below is an explicitly labeled EDI prototype assessment built on synthetic demo scenarios — it is not a BP objective or scoring model.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => openEvidence({ sourceId: STRATEGY_SUMMARY.sourceId, title: 'BP Strategy and Outlook Update — December 2026', section: 'Strategy and targets', period: '15 Dec 2026' })}
            >
              <ShieldCheck size={13} /> Evidence
            </button>
            <a href={STRATEGY_SUMMARY.sourceUrl} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
              Public source <ArrowRight size={13} />
            </a>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {STRATEGY_SUMMARY.planPrices.map((p) => (
            <div key={p.label} className="rounded-xl border border-line bg-panel2 px-3 py-2.5">
              <p className="kicker flex items-center gap-1">
                Plan assumption <InfoTip content={STRATEGY_SUMMARY.planPricesNote} side="bottom" wide />
              </p>
              <p className="mt-0.5 text-[12px] font-medium text-muted">{p.label}</p>
              <p className="tnum text-[17px] font-semibold text-ink">{p.value}</p>
            </div>
          ))}
        </div>
        <p className="mt-2 text-[11px] leading-snug text-faint">{STRATEGY_SUMMARY.planPricesNote}</p>
      </div>

      {/* Pillars */}
      <SectionCard
        title="Six strategic pillars"
        subtitle="As announced in the 15 December 2026 Strategy and Outlook Update"
        action={<Badge tone="sky">PUBLIC GUIDANCE</Badge>}
      >
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
          {STRATEGY_SUMMARY.pillars.map((p, i) => (
            <div key={p.title} className="rounded-xl border border-line bg-panel2 p-3">
              <div className="flex items-center gap-2">
                <span className="tnum flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--c-sky-soft)] text-[11px] font-bold text-sky">{i + 1}</span>
                <p className="text-[13px] font-semibold text-ink">{p.title}</p>
              </div>
              <p className="mt-1.5 text-[12px] leading-relaxed text-muted">{p.detail}</p>
            </div>
          ))}
        </div>
      </SectionCard>

      {/* Measure changes + ROACE callout */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <SectionCard className="lg:col-span-2" title="Reporting and measure changes to watch" subtitle="These changes make several 2026 figures non-comparable with earlier definitions" action={<Badge tone="amber">DEFINITION CHANGES</Badge>}>
          <ul className="space-y-2">
            {STRATEGY_SUMMARY.measureChanges.map((m, i) => (
              <li key={i} className="flex items-start gap-2.5 rounded-lg border border-line bg-panel2 px-3 py-2 text-[12.5px] leading-relaxed text-ink/90">
                <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber" />
                <span>{m}</span>
              </li>
            ))}
          </ul>
        </SectionCard>

        <Callout tone="amber" icon={<Info size={16} />} title="ROACE definition change — do not mix bases" className="!items-start">
          <div className="space-y-2 text-[12.5px] leading-relaxed">
            <p>
              <span className="font-semibold text-ink">FY 2025 reported ROACE (prior definition):</span>{' '}
              <span className="tnum font-semibold">{roaceFact ? `${fmtNum(Number(roaceFact.value), 1)}%` : '13.9%'}</span>
            </p>
            <p>
              <span className="font-semibold text-ink">2025 baseline (broader definition):</span>{' '}
              <span className="tnum font-semibold">{roaceBaseline ? `${fmtNum(Number(roaceBaseline.value), 0)}%` : '11%'}</span>
            </p>
            <p>
              <span className="font-semibold text-ink">2030 target (broader definition):</span>{' '}
              <span className="font-semibold text-ink">{roaceTarget && typeof roaceTarget.value === 'string' ? roaceTarget.value : 'Above 15% by 2030'}</span>
            </p>
            <p className="text-[11.5px] text-muted">
              The broader definition includes lease liabilities and goodwill in capital employed. EDI never places the 13.9% prior-basis figure next to the &gt;15% target as if
              they were comparable, and never calculates a progress percentage across the two bases.
            </p>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => openEvidence({ sourceId: roaceFact?.sourceId ?? 'BP_STRATEGY_2026', title: 'BP Strategy and Outlook Update — December 2026', section: 'ROACE definition', period: 'FY 2025 / 2030 target' })}
            >
              <ShieldCheck size={12} /> Open evidence
            </button>
          </div>
        </Callout>
      </div>

      {/* Targets */}
      <section id="strategy-targets" className="space-y-3">
        <div>
          <p className="kicker flex items-center gap-1.5">
            <Target size={12} /> Targets tracker · {targets.length} published targets & measures
          </p>
          <h2 className="section-title mt-1">Targets with dates, baselines and latest actuals</h2>
          <p className="mt-0.5 max-w-3xl text-[12px] leading-snug text-muted">
            Progress is calculated only where comparable public data exists. Where a target has not started, uses a different definition or lacks a disclosed actual, the tracker
            says <span className="font-medium text-ink">Not calculable</span> or <span className="font-medium text-ink">Not comparable</span> instead of estimating.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {targets.map((t) => {
            const src = state.sources.find((s) => s.id === t.sourceId);
            return (
              <div key={t.id} className="card flex flex-col gap-2 p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="text-[13.5px] font-semibold leading-snug text-ink">{t.name}</p>
                  <Badge tone={t.progress.calculable ? 'teal' : 'amber'} icon={t.progress.calculable ? <CheckCircle2 size={11} /> : <CircleDashed size={11} />}>
                    {t.progress.calculable ? 'Calculable' : t.progress.label}
                  </Badge>
                </div>
                <div className="grid grid-cols-1 gap-1.5 text-[12px] leading-snug sm:grid-cols-2">
                  <div className="rounded-lg border border-line bg-panel2 px-2.5 py-1.5">
                    <p className="kicker">Target · {t.targetDate}</p>
                    <p className="mt-0.5 text-ink">{t.target}</p>
                  </div>
                  <div className="rounded-lg border border-line bg-panel2 px-2.5 py-1.5">
                    <p className="kicker">Baseline</p>
                    <p className="mt-0.5 text-muted">{t.baseline}</p>
                  </div>
                  <div className="rounded-lg border border-line bg-panel2 px-2.5 py-1.5 sm:col-span-2">
                    <p className="kicker">Latest actual</p>
                    <p className="mt-0.5 text-muted">{t.latestActual}</p>
                  </div>
                </div>
                {t.progress.calculable ? (
                  <div className="rounded-lg border border-[var(--c-teal)]/30 bg-[var(--c-teal-soft)] px-2.5 py-2">
                    <p className="text-[12px] font-semibold text-teal">{t.progress.label}</p>
                    <p className="mt-0.5 text-[11.5px] leading-snug text-ink/90">{t.progress.detail}</p>
                  </div>
                ) : (
                  <p className="text-[11.5px] leading-snug text-muted">
                    <span className="font-medium text-ink">Progress:</span> {t.progress.detail}
                  </p>
                )}
                <p className="text-[11px] leading-snug text-faint">
                  <span className="font-medium text-muted">Methodology:</span> {t.methodology}
                </p>
                <p className="flex items-start gap-1.5 text-[11px] leading-snug text-amber/90">
                  <AlertTriangle size={12} className="mt-0.5 shrink-0" /> {t.caution}
                </p>
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
                  <button
                    type="button"
                    onClick={() => openEvidence({ sourceId: t.sourceId, title: src?.name ?? t.sourceTitle, section: t.name, period: t.targetDate })}
                    className="inline-flex items-center gap-1 text-[11.5px] font-medium text-teal hover:underline"
                  >
                    <ShieldCheck size={12} /> {src?.name ?? t.sourceTitle}
                  </button>
                  <Badge tone="sky">GUIDANCE / TARGET</Badge>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Decision alignment */}
      <SectionCard
        title="Decision alignment view (prototype assessment)"
        subtitle="Scores the synthetic scenarios linked to a chosen decision across seven dimensions. Weights and asset-class profiles are EDI application judgements — clearly separate from BP's published objectives."
        action={<Badge tone="amber">PROTOTYPE SCORING · NOT A BP CRITERION</Badge>}
      >
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[320px_1fr]">
          <div className="space-y-3">
            <label className="block">
              <span className="label">Decision to assess</span>
              <select className="input h-9 !text-[12.5px]" value={decision?.id ?? ''} onChange={(e) => setDecisionId(e.target.value)} aria-label="Decision to assess">
                {state.decisions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.id.toUpperCase()} · {d.title}
                  </option>
                ))}
              </select>
            </label>
            <div className="rounded-xl border border-line bg-panel2 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="kicker flex items-center gap-1.5">
                  <SlidersHorizontal size={11} /> Prototype dimension weights
                </p>
                <button type="button" onClick={() => setWeights({ ...DEFAULT_STRATEGY_WEIGHTS })} className="inline-flex items-center gap-1 text-[11px] font-medium text-muted hover:text-ink">
                  <RotateCcw size={11} /> Reset
                </button>
              </div>
              <div className="space-y-2.5">
                {STRATEGY_DIMENSIONS.map((d) => (
                  <div key={d.id}>
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor={`w-${d.id}`} className="flex items-center gap-1 text-[11.5px] font-medium text-ink">
                        {d.label} <InfoTip content={d.description} side="top" wide />
                      </label>
                      <span className="tnum text-[11.5px] text-muted">
                        {weights[d.id]} <span className="text-faint">({Math.round((Math.max(0, weights[d.id]) / totalWeight) * 100)}%)</span>
                      </span>
                    </div>
                    <input
                      id={`w-${d.id}`}
                      type="range"
                      min={0}
                      max={40}
                      step={1}
                      value={weights[d.id]}
                      onChange={(e) => setWeights((w) => ({ ...w, [d.id]: Number(e.target.value) }))}
                      className="mt-1 w-full accent-[var(--c-lime)]"
                    />
                  </div>
                ))}
              </div>
              <p className="mt-2 text-[10.5px] leading-snug text-faint">Weights are normalised by their total ({totalWeight}). Changing them re-scores instantly.</p>
            </div>
          </div>

          <div className="min-w-0 space-y-3">
            {!decision ? (
              <Callout tone="sky" icon={<Info size={14} />}>
                No decisions exist in this workspace. Create one in Decision Studio to assess alignment.
              </Callout>
            ) : candidates.length === 0 ? (
              <Callout tone="amber" icon={<AlertTriangle size={14} />}>
                {decision.id.toUpperCase()} has no linked scenarios. Add scenarios in Decision Studio to run the alignment assessment.
              </Callout>
            ) : (
              <>
                {assessment.map((a, rank) => (
                  <div key={a.optionId} className="rounded-xl border border-line bg-panel2 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`tnum flex h-7 w-7 items-center justify-center rounded-lg text-[12px] font-bold ${rank === 0 ? 'bg-[var(--c-lime-soft)] text-lime' : 'bg-panel text-muted'}`}>#{rank + 1}</span>
                        <div>
                          <p className="text-[13px] font-semibold text-ink">{a.optionName}</p>
                          <p className="text-[11px] text-faint">
                            {candidates.find((c) => c.id === a.optionId)?.assetClass} · synthetic demo scenario
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="tnum text-[20px] font-semibold leading-none text-ink">{a.weightedScore.toFixed(1)}</p>
                        <p className="text-[10.5px] uppercase tracking-wide text-faint">weighted score / 100</p>
                      </div>
                    </div>
                    <div className="mt-2.5 space-y-2">
                      {a.scores.map((s) => (
                        <details key={s.dimension} className="group rounded-lg border border-line bg-panel px-2.5 py-1.5">
                          <summary className="flex cursor-pointer list-none items-center gap-2 text-[12px]">
                            <span className="w-[128px] shrink-0 truncate font-medium text-ink sm:w-[160px]">{STRATEGY_DIMENSIONS.find((d) => d.id === s.dimension)?.label ?? s.dimension}</span>
                            <span className="min-w-0 flex-1">
                              <Meter value={s.score / 100} tone={s.score >= 60 ? 'teal' : s.score >= 40 ? 'lime' : 'amber'} label={`${s.dimension} score`} height={6} />
                            </span>
                            <span className="tnum w-10 shrink-0 text-right font-semibold text-ink">{s.score.toFixed(0)}</span>
                            <span className="tnum w-12 shrink-0 text-right text-[11px] text-faint">w {Math.round((Math.max(0, s.weight) / totalWeight) * 100)}%</span>
                          </summary>
                          <div className="mt-1.5 space-y-1 border-t border-line pt-1.5 text-[11.5px] leading-snug">
                            <p className="text-muted">{s.rationale}</p>
                            <p className="text-faint">Evidence: {s.evidence}</p>
                          </div>
                        </details>
                      ))}
                    </div>
                  </div>
                ))}
                <p className="text-[11px] leading-snug text-faint">
                  Scenario results behind these scores are model estimates: {assessment.map((a) => `${a.optionName} (NPV ${fmtUsdM(candidates.find((c) => c.id === a.optionId)?.result.npv ?? 0)})`).join('; ')}. Expand a
                  dimension to see its rationale and evidence. This assessment is a prototype decision aid and does not represent BP strategy, targets or investment criteria.
                </p>
              </>
            )}
            <div className="flex flex-wrap gap-2">
              <Link to={`/decisions/${decision?.id ?? ''}`} className="btn btn-secondary btn-sm">
                <Calculator size={13} /> Open {decision?.id.toUpperCase()} in Decision Studio
              </Link>
              <Link to="/strategy#strategy-targets" className="btn btn-ghost btn-sm" onClick={(e) => e.preventDefault()}>
                <Target size={13} /> {targets.length} targets tracked above
              </Link>
            </div>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
