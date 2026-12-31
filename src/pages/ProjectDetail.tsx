import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Copy,
  FlaskConical,
  Gavel,
  MapPin,
  Pencil,
  Plus,
  ShieldAlert,
  Users,
} from 'lucide-react';
import clsx from 'clsx';
import { useApp } from '@/store/AppStore';
import {
  makeDuplicatedProject,
  makeNewDecision,
  makeScenarioFromTemplate,
  makeActivity,
  type ProjectInput,
} from '@/store/factories';
import { Badge, Button, Callout, DecisionStatusBadge, EmptyState, Field, Meter, Modal, ProjectStatusBadge, type Tone } from '@/components/ui';
import { SectionCard } from '@/components/SectionCard';
import { ProjectFormModal } from '@/components/ProjectFormModal';
import { CashFlowChart } from '@/components/charts';
import { computePortfolioMetrics, projectBaseResultCached, projectRisk } from '@/domain/portfolio';
import { TEMPLATE_META, isLevelizedCostEligible, resultForScenario } from '@/domain/seed';
import { fmtDate, fmtEmissions, fmtIntensity, fmtMWh, fmtPct, fmtPrice, fmtUsdM } from '@/domain/format';
import type { Milestone, PriorityMode, ScenarioTemplateKey } from '@/types/models';
import { PRIORITY_PRESETS } from '@/domain/scoring';
import { regionProfile } from '@/domain/regions';

const TEMPLATE_KEYS: ScenarioTemplateKey[] = ['base', 'high-demand', 'capital-cost-pressure', 'accelerated-decarbonization', 'low-energy-prices'];

const MILESTONE_TONE: Record<Milestone['status'], Tone> = {
  complete: 'teal',
  'on-track': 'sky',
  'at-risk': 'amber',
  pending: 'muted',
};

const MILESTONE_LABEL: Record<Milestone['status'], string> = {
  complete: 'Complete',
  'on-track': 'On track',
  'at-risk': 'At risk',
  pending: 'Pending',
};

const RISK_TONE: Record<'Low' | 'Medium' | 'High', Tone> = { Low: 'teal', Medium: 'amber', High: 'rose' };

export default function ProjectDetail() {
  const { projectId } = useParams<{ projectId: string }>();
  const { state, dispatch, getMeta, toast } = useApp();
  const navigate = useNavigate();

  const project = state.projects.find((p) => p.id === projectId);

  const [editOpen, setEditOpen] = useState(false);
  const [scenarioOpen, setScenarioOpen] = useState(false);
  const [decisionOpen, setDecisionOpen] = useState(false);
  const [templateKey, setTemplateKey] = useState<ScenarioTemplateKey>('base');
  const [scenarioName, setScenarioName] = useState('');
  const [scenarioError, setScenarioError] = useState<string | null>(null);
  const [decTitle, setDecTitle] = useState('');
  const [decQuestion, setDecQuestion] = useState('');
  const [decScenarioIds, setDecScenarioIds] = useState<string[]>([]);
  const [decMode, setDecMode] = useState<PriorityMode>('balanced');
  const [decError, setDecError] = useState<string | null>(null);

  const linkedScenarios = useMemo(
    () => (project ? state.scenarios.filter((s) => s.projectId === project.id) : []),
    [state.scenarios, project],
  );
  const scenarioResults = useMemo(
    () => (project ? linkedScenarios.map((s) => ({ scenario: s, result: resultForScenario(s, state.projects) })) : []),
    [linkedScenarios, state.projects],
  );
  const relatedDecisions = useMemo(() => {
    if (!project) return [];
    const scenarioIds = new Set(linkedScenarios.map((s) => s.id));
    return state.decisions.filter((d) => d.projectIds.includes(project.id) || d.scenarioIds.some((id) => scenarioIds.has(id)));
  }, [state.decisions, project, linkedScenarios]);

  if (!project) {
    return (
      <div className="card">
        <EmptyState
          icon={<ShieldAlert size={20} />}
          title="Project not found"
          body={`No demonstration project exists with ID “${projectId ?? ''}”. It may have been removed by a workspace reset.`}
          action={
            <Link to="/portfolio" className="btn btn-primary btn-sm">
              <ArrowLeft size={13} /> Back to Portfolio
            </Link>
          }
        />
      </div>
    );
  }

  const base = projectBaseResultCached(project);
  const risk = projectRisk(project);
  const lcoeEligible = isLevelizedCostEligible(project.assetType);
  const capitalEfficiency = project.capitalCost > 0 ? base.npv / project.capitalCost : null;
  const annualEmissions = project.annualOutputMWh * project.emissionsFactor;
  const annualRevenue = project.annualOutputMWh * project.energyPricePerMWh * 1e-6;
  const regionInfo = regionProfile(project.region);
  const portfolioShare = (() => {
    const m = computePortfolioMetrics(state.projects);
    return m.capitalCommitted > 0 && project.status !== 'Proposal' ? project.capitalCost / m.capitalCommitted : null;
  })();

  function handleEdit(input: ProjectInput) {
    if (!project) return;
    const meta = getMeta();
    const updated = {
      ...project,
      ...input,
      latitude: project.latitude,
      longitude: project.longitude,
      description: input.description?.trim() || project.description,
      sponsor: input.sponsor?.trim() || 'EDI Demo Portfolio',
      opexInflation: input.opexInflation ?? 0.02,
      carbonPrice: input.carbonPrice ?? 30,
      currency: 'USD' as const,
      updatedAt: meta.nowIso,
    };
    const changed: string[] = [];
    if (updated.name !== project.name) changed.push('name');
    if (updated.status !== project.status) changed.push(`status → ${updated.status}`);
    if (updated.capitalCost !== project.capitalCost) changed.push('capital cost');
    if (updated.annualOutputMWh !== project.annualOutputMWh) changed.push('annual output');
    if (updated.energyPricePerMWh !== project.energyPricePerMWh) changed.push('energy price');
    if (updated.emissionsFactor !== project.emissionsFactor) changed.push('emissions factor');
    if (updated.discountRate !== project.discountRate) changed.push('discount rate');
    const activity = makeActivity(meta, state.activities, {
      type: 'project.updated',
      entityType: 'project',
      entityId: project.id,
      entityLabel: updated.name,
      summary: `Edited ${updated.name}${changed.length ? ` (${changed.join(', ')})` : ''}. Linked scenario results and decision recommendations recalculated.`,
    });
    dispatch({ type: 'project/update', project: updated, activity });
    setEditOpen(false);
    toast(`${updated.name} updated. Linked recommendations were recalculated.`, 'success');
  }

  function handleDuplicate() {
    if (!project) return;
    try {
      const meta = getMeta();
      const { project: copy, activity } = makeDuplicatedProject(meta, state.projects, state.activities, project);
      dispatch({ type: 'project/duplicate', project: copy, activity });
      toast(`Duplicated as ${copy.name}. New project starts without scenarios.`, 'success');
      navigate(`/portfolio/${copy.id}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not duplicate the project.', 'error');
    }
  }

  function openScenarioModal() {
    setTemplateKey('base');
    setScenarioName('');
    setScenarioError(null);
    setScenarioOpen(true);
  }

  function handleCreateScenario(e: FormEvent) {
    e.preventDefault();
    if (!project) return;
    try {
      const meta = getMeta();
      const { scenario, activity } = makeScenarioFromTemplate(meta, state.scenarios, state.activities, project, templateKey, scenarioName);
      if (scenarioName.trim() && scenarioName.trim().length < 2) {
        setScenarioError('Scenario name must be at least 2 characters.');
        return;
      }
      dispatch({ type: 'scenario/create', scenario, activity });
      setScenarioOpen(false);
      toast(`Scenario “${scenario.name}” created for ${project.name}.`, 'success');
      navigate(`/scenario-lab/${scenario.id}`);
    } catch (err) {
      setScenarioError(err instanceof Error ? err.message : 'Could not create the scenario.');
    }
  }

  function openDecisionModal() {
    setDecTitle(project ? `${project.name} — investment case` : '');
    setDecQuestion(project ? `Under current assumptions, which scenario for ${project.name} should be progressed for further assessment?` : '');
    setDecScenarioIds(linkedScenarios.slice(0, 3).map((s) => s.id));
    setDecMode('balanced');
    setDecError(null);
    setDecisionOpen(true);
  }

  function handleCreateDecision(e: FormEvent) {
    e.preventDefault();
    if (!project) return;
    try {
      const meta = getMeta();
      const { decision, activity } = makeNewDecision(meta, state.decisions, state.activities, state.scenarios, state.projects, {
        title: decTitle,
        businessQuestion: decQuestion,
        projectIds: [project.id],
        scenarioIds: decScenarioIds,
        priorityMode: decMode,
      });
      dispatch({ type: 'decision/create', decision, activity });
      setDecisionOpen(false);
      toast(`Decision ${decision.id.toUpperCase()} created as a draft.`, 'success');
      navigate(`/decisions/${decision.id}`);
    } catch (err) {
      setDecError(err instanceof Error ? err.message : 'Could not create the decision.');
    }
  }

  return (
    <div className="space-y-4">
      <Link to="/portfolio" className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted transition-colors hover:text-ink">
        <ArrowLeft size={14} /> Back to Portfolio
      </Link>

      {/* Summary header */}
      <section id="project-summary" className="card p-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <p className="kicker flex flex-wrap items-center gap-1.5">
              <span>{project.id.toUpperCase()}</span> · <span>{project.assetType}</span> · <Badge tone="lime">DEMO DATA</Badge> <Badge tone="amber">MODEL OUTPUT</Badge>
            </p>
            <h2 className="mt-1 text-[22px] font-semibold leading-tight tracking-tight text-ink">{project.name}</h2>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted">
              <span className="inline-flex items-center gap-1">
                <MapPin size={13} /> {project.country} · {project.region}
              </span>
              <span className="inline-flex items-center gap-1">
                <Users size={13} /> Sponsor: {project.sponsor}
              </span>
              <ProjectStatusBadge status={project.status} />
              <span className="text-faint">
                Updated {fmtDate(project.updatedAt)}
              </span>
            </p>
            <p className="mt-2 max-w-3xl text-[13px] leading-relaxed text-ink/85">{project.description}</p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="secondary" icon={<Pencil size={13} />} onClick={() => setEditOpen(true)}>
              Edit
            </Button>
            <Button size="sm" variant="secondary" icon={<Copy size={13} />} onClick={handleDuplicate}>
              Duplicate
            </Button>
            <Button size="sm" variant="secondary" icon={<FlaskConical size={13} />} onClick={openScenarioModal}>
              Create scenario
            </Button>
            <Button size="sm" variant="primary" icon={<Gavel size={13} />} onClick={openDecisionModal}>
              Submit decision
            </Button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Stat label="Capital cost" value={fmtUsdM(project.capitalCost)} note="Year 0, USD millions" />
          <Stat label="Base NPV" value={fmtUsdM(base.npv)} note={`At ${fmtPct(project.discountRate, 1)} discount rate`} tone={base.npv >= 0 ? 'teal' : 'amber'} />
          <Stat
            label="Payback"
            value={base.paybackPeriodYears === null ? 'Not reached' : `${base.paybackPeriodYears} yrs`}
            note={base.paybackYear === null ? 'Within horizon' : `Cumulative cash flow turns positive in ${base.paybackYear}`}
            tone={base.paybackPeriodYears === null ? 'amber' : undefined}
          />
          <Stat label="Annual output" value={fmtMWh(project.annualOutputMWh)} note={`From ${project.startYear + 1} · ${project.analysisYears}-year horizon`} />
          <Stat label="Levelized cost" value={base.levelizedCost === null ? 'n/a' : fmtPrice(base.levelizedCost, 'MWh')} note={lcoeEligible ? 'Capital + discounted opex ÷ discounted output' : `${project.assetType}: levelized cost not meaningful`} />
          <Stat label="Capital efficiency" value={capitalEfficiency === null ? 'n/a' : `${capitalEfficiency.toFixed(2)}×`} note="NPV per USD of capital" tone={capitalEfficiency !== null && capitalEfficiency >= 0 ? 'teal' : 'amber'} />
        </div>
      </section>

      {project.status === 'Proposal' ? (
        <Callout tone="amber" icon={<ShieldAlert size={15} />}>
          <span className="text-[12px] leading-snug">
            This asset is a <span className="font-semibold text-ink">pipeline proposal</span>. Its base economics are shown for screening only and it is excluded from committed
            portfolio totals (capital, NPV, output and emissions) until its status changes to Under review, Active development or Operating.
          </span>
        </Callout>
      ) : null}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {/* Cash flow */}
        <SectionCard
          className="xl:col-span-2"
          title="Base-case cash flow"
          subtitle="Net cash flow (bars) and cumulative discounted cash flow (line), USD millions. Computed from the project’s submitted base assumptions."
          action={<Badge tone="amber">MODEL ESTIMATE</Badge>}
        >
          <CashFlowChart result={base} height={280} />
          <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <MiniStat label="Total discounted operating CF" value={fmtUsdM(base.totalDiscountedCashFlow)} />
            <MiniStat label="First revenue year" value={base.firstRevenueYear === null ? 'None in horizon' : String(base.firstRevenueYear)} />
            <MiniStat label="Lifetime output" value={fmtMWh(base.lifetimeOutput)} />
            <MiniStat label="Lifetime operational emissions" value={fmtEmissions(base.lifetimeEmissions)} />
          </div>
        </SectionCard>

        {/* Risk */}
        <SectionCard
          title="Risk indicator"
          subtitle="Derived from sensitivity, asset class, stage and scale"
          action={<Badge tone={RISK_TONE[risk.level]}>{risk.level} · {risk.score}/100</Badge>}
        >
          <Meter value={risk.score / 100} tone={RISK_TONE[risk.level]} label={`Risk score ${risk.score} of 100`} height={7} />
          <ul className="mt-3 space-y-1.5">
            {risk.drivers.map((d) => (
              <li key={d} className="rounded-lg border border-line bg-panel2 px-2.5 py-2 text-[12px] leading-snug text-ink/85">
                {d}
              </li>
            ))}
          </ul>
          {risk.topSensitivity ? (
            <div className="mt-3 rounded-lg border border-line bg-panel2 px-3 py-2">
              <p className="kicker">Most sensitive input</p>
              <p className="mt-0.5 text-[13px] font-semibold text-ink">{risk.topSensitivity.input}</p>
              <p className="tnum mt-0.5 text-[11.5px] text-muted">
                NPV ranges {fmtUsdM(risk.topSensitivity.low)} to {fmtUsdM(risk.topSensitivity.high)} across ±20% ({fmtUsdM(risk.topSensitivity.swing)} swing).
              </p>
            </div>
          ) : null}
          <p className="mt-3 text-[11px] leading-snug text-faint">
            Screening heuristic for the demonstration portfolio — not a formal BP risk rating. See Scenario Lab for full sensitivities and stress tests.
          </p>
        </SectionCard>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Assumptions */}
        <SectionCard title="Submitted base assumptions" subtitle="Inputs stored on the project record; used for base NPV and as the starting point for scenarios">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-0 sm:grid-cols-2">
            <AssumptionRow label="Capital cost" value={fmtUsdM(project.capitalCost)} />
            <AssumptionRow label="Annual operating cost" value={fmtUsdM(project.annualOperatingCost)} />
            <AssumptionRow label="Annual output" value={fmtMWh(project.annualOutputMWh)} />
            <AssumptionRow label="Energy price" value={fmtPrice(project.energyPricePerMWh, 'MWh')} />
            <AssumptionRow label="Opex inflation" value={`${fmtPct(project.opexInflation, 1)} / yr`} />
            <AssumptionRow label="Carbon price" value={fmtPrice(project.carbonPrice, 'tCO2e')} />
            <AssumptionRow label="Emissions factor" value={`${project.emissionsFactor.toFixed(3)} tCO2e/MWh`} />
            <AssumptionRow label="Annual operational emissions" value={fmtEmissions(annualEmissions)} />
            <AssumptionRow label="Annual modeled revenue (year 1)" value={fmtUsdM(annualRevenue)} />
            <AssumptionRow label="Start year / horizon" value={`${project.startYear} · ${project.analysisYears} years`} />
            <AssumptionRow label="Discount rate" value={fmtPct(project.discountRate, 1)} />
            <AssumptionRow label="Lifetime emissions intensity" value={base.lifetimeEmissionsIntensity === null ? 'n/a' : fmtIntensity(base.lifetimeEmissionsIntensity, 'tCO2e/MWh')} />
          </dl>
          {portfolioShare !== null ? (
            <p className="mt-3 rounded-lg border border-line bg-panel2 px-3 py-2 text-[11.5px] leading-snug text-muted">
              This asset represents <span className="tnum font-semibold text-ink">{fmtPct(portfolioShare, 1)}</span> of committed demonstration portfolio capital (
              {fmtUsdM(project.capitalCost)} of {fmtUsdM(computePortfolioMetrics(state.projects).capitalCommitted)}).
            </p>
          ) : null}
          <p className="mt-2 text-[11px] leading-snug text-faint">
            Regional demand context ({regionInfo.name}): synthetic base demand growth {fmtPct(regionInfo.growth.base, 1)} per year — demonstration data only, not used in this project’s
            cash flow.
          </p>
        </SectionCard>

        {/* Milestones */}
        <SectionCard title="Milestones" subtitle="Illustrative delivery timeline for the demonstration asset" action={<Badge tone="lime">DEMO DATA</Badge>}>
          <ol className="relative ml-1.5 space-y-3 border-l border-line pl-4">
            {project.milestones.map((m) => (
              <li key={m.id} className="relative">
                <span
                  className={clsx(
                    'absolute -left-[22px] top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full border-2 border-panel',
                    m.status === 'complete' ? 'bg-teal' : m.status === 'on-track' ? 'bg-sky' : m.status === 'at-risk' ? 'bg-amber' : 'bg-panel3 border-linestrong',
                  )}
                  aria-hidden="true"
                >
                  {m.status === 'complete' ? <CheckCircle2 size={9} className="text-bg" /> : null}
                </span>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13px] font-medium text-ink">{m.label}</p>
                  <Badge tone={MILESTONE_TONE[m.status]}>{MILESTONE_LABEL[m.status]}</Badge>
                </div>
                <p className="mt-0.5 flex items-center gap-1 text-[11.5px] text-faint">
                  <Clock size={11} /> Target {fmtDate(m.dueDate)}
                </p>
              </li>
            ))}
          </ol>
        </SectionCard>
      </div>

      {/* Risks */}
      <SectionCard title="Risk register" subtitle="Standard risk library applied to this asset class — synthetic demonstration content" action={<Badge tone="lime">DEMO DATA</Badge>}>
        <div className="overflow-x-auto">
          <table className="table-base">
            <thead>
              <tr>
                <th scope="col">Risk factor</th>
                <th scope="col">Likelihood</th>
                <th scope="col">Impact</th>
                <th scope="col">Mitigation</th>
              </tr>
            </thead>
            <tbody>
              {project.risks.map((r) => (
                <tr key={r.label}>
                  <td className="font-medium text-ink">{r.label}</td>
                  <td>
                    <Badge tone={RISK_TONE[r.likelihood]}>{r.likelihood}</Badge>
                  </td>
                  <td>
                    <Badge tone={RISK_TONE[r.impact]}>{r.impact}</Badge>
                  </td>
                  <td className="max-w-[460px] text-[12.5px] leading-snug text-muted">{r.mitigation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>

      {/* Linked scenarios */}
      <SectionCard
        title="Linked scenarios"
        subtitle="Engine outputs for every scenario built on this project. Open a scenario to edit assumptions, run sensitivities or compare."
        action={
          <Button size="sm" variant="secondary" icon={<Plus size={13} />} onClick={openScenarioModal}>
            Create scenario
          </Button>
        }
      >
        {scenarioResults.length === 0 ? (
          <EmptyState
            icon={<FlaskConical size={18} />}
            title="No scenarios yet"
            body="Create a scenario from one of the five templates to model how this asset performs under different assumptions."
            action={
              <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={openScenarioModal}>
                Create scenario
              </Button>
            }
            className="!py-6"
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th scope="col">Scenario</th>
                  <th scope="col">Type</th>
                  <th scope="col" className="text-right">Capital req.</th>
                  <th scope="col" className="text-right">NPV</th>
                  <th scope="col" className="text-right">Payback</th>
                  <th scope="col" className="text-right">Lifetime emissions</th>
                  <th scope="col" className="text-right">
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {scenarioResults.map(({ scenario, result }) => (
                  <tr key={scenario.id}>
                    <td>
                      <Link to={`/scenario-lab/${scenario.id}`} className="font-medium text-ink hover:text-lime hover:underline">
                        {scenario.name}
                      </Link>
                      <span className="block text-[11px] text-faint">{scenario.id.toUpperCase()}</span>
                    </td>
                    <td>
                      <Badge tone={scenario.isDemoPreset ? 'sky' : 'lime'}>{scenario.isDemoPreset ? 'Template preset' : 'User scenario'}</Badge>
                    </td>
                    <td className="tnum text-right">{fmtUsdM(result.capitalRequirement)}</td>
                    <td className={clsx('tnum text-right font-medium', result.npv >= 0 ? 'text-ink' : 'text-amber')}>{fmtUsdM(result.npv)}</td>
                    <td className="tnum text-right text-muted">{result.paybackPeriodYears === null ? 'Not reached' : `${result.paybackPeriodYears} yrs`}</td>
                    <td className="tnum text-right">{fmtEmissions(result.lifetimeEmissions)}</td>
                    <td className="text-right">
                      <Link to={`/scenario-lab/${scenario.id}`} className="btn btn-ghost btn-sm">
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {/* Related decisions */}
      <SectionCard title="Decision history" subtitle="Decisions that reference this project or one of its scenarios">
        {relatedDecisions.length === 0 ? (
          <p className="rounded-lg border border-line bg-panel2 px-3 py-3 text-[12.5px] text-muted">
            No decisions reference this project yet. Use <span className="font-medium text-ink">Submit decision</span> above to create a draft decision linking its scenarios.
          </p>
        ) : (
          <ul className="space-y-2">
            {relatedDecisions.map((d) => (
              <li key={d.id}>
                <Link to={`/decisions/${d.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-panel2 px-3 py-2.5 transition-colors hover:border-linestrong">
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-ink">{d.title}</p>
                    <p className="text-[11.5px] text-faint">
                      {d.id.toUpperCase()} · {d.scenarioIds.length} linked scenario{d.scenarioIds.length === 1 ? '' : 's'} · Updated {fmtDate(d.updatedAt)}
                    </p>
                  </div>
                  <DecisionStatusBadge status={d.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {/* Edit modal */}
      <ProjectFormModal open={editOpen} onClose={() => setEditOpen(false)} mode="edit" project={project} onSubmit={handleEdit} />

      {/* Create scenario modal */}
      <Modal
        open={scenarioOpen}
        onClose={() => setScenarioOpen(false)}
        title="Create scenario"
        description={`Start from a template applied to ${project.name}’s submitted assumptions. The new scenario is fully editable.`}
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setScenarioOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="create-scenario-form">
              Create scenario
            </Button>
          </>
        }
      >
        <form id="create-scenario-form" className="space-y-3" onSubmit={handleCreateScenario} noValidate>
          {scenarioError ? (
            <p className="rounded-lg border border-[rgba(240,113,120,0.34)] bg-[var(--c-rose-soft)] px-3 py-2 text-[12px] text-rose" role="alert">
              {scenarioError}
            </p>
          ) : null}
          <fieldset>
            <legend className="label">Template</legend>
            <div className="space-y-1.5">
              {TEMPLATE_KEYS.map((k) => {
                const active = templateKey === k;
                return (
                  <label
                    key={k}
                    className={clsx(
                      'flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 transition-colors',
                      active ? 'border-[var(--c-lime)]/60 bg-[var(--c-lime-soft)]' : 'border-line bg-panel2 hover:border-linestrong',
                    )}
                  >
                    <input type="radio" name="template" className="mt-1 accent-[var(--c-lime)]" checked={active} onChange={() => setTemplateKey(k)} />
                    <span>
                      <span className="block text-[13px] font-medium text-ink">{TEMPLATE_META[k].name}</span>
                      <span className="block text-[11.5px] leading-snug text-muted">{TEMPLATE_META[k].tagline}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <Field label="Scenario name (optional)" htmlFor="new-scenario-name" hint={`Leave blank to use “${TEMPLATE_META[templateKey].name}”.`}>
            <input id="new-scenario-name" className="input" value={scenarioName} onChange={(e) => setScenarioName(e.target.value)} placeholder={TEMPLATE_META[templateKey].name} autoComplete="off" />
          </Field>
        </form>
      </Modal>

      {/* Submit decision modal */}
      <Modal
        open={decisionOpen}
        onClose={() => setDecisionOpen(false)}
        title="Submit decision"
        description="Creates a draft decision linking selected scenarios. A draft implies no financial commitment — it enters review only after you submit it in Decision Studio."
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDecisionOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="submit-decision-form">
              Create draft decision
            </Button>
          </>
        }
      >
        <form id="submit-decision-form" className="space-y-3" onSubmit={handleCreateDecision} noValidate>
          {decError ? (
            <p className="rounded-lg border border-[rgba(240,113,120,0.34)] bg-[var(--c-rose-soft)] px-3 py-2 text-[12px] text-rose" role="alert">
              {decError}
            </p>
          ) : null}
          <Field label="Decision title" htmlFor="dec-title">
            <input id="dec-title" className="input" value={decTitle} onChange={(e) => setDecTitle(e.target.value)} autoComplete="off" />
          </Field>
          <Field label="Business question" htmlFor="dec-question" hint="What is the decision-maker being asked to weigh?">
            <textarea id="dec-question" className="input min-h-[70px] resize-y" value={decQuestion} onChange={(e) => setDecQuestion(e.target.value)} />
          </Field>
          <fieldset>
            <legend className="label">Link scenarios ({decScenarioIds.length} selected)</legend>
            {linkedScenarios.length === 0 ? (
              <p className="rounded-lg border border-line bg-panel2 px-3 py-2.5 text-[12px] text-muted">
                This project has no scenarios yet. Close this dialog and create a scenario first — a decision must link at least one scenario.
              </p>
            ) : (
              <div className="space-y-1.5">
                {linkedScenarios.map((s) => {
                  const active = decScenarioIds.includes(s.id);
                  return (
                    <label key={s.id} className={clsx('flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-[12.5px]', active ? 'border-[var(--c-lime)]/60 bg-[var(--c-lime-soft)]' : 'border-line bg-panel2 hover:border-linestrong')}>
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5 accent-[var(--c-lime)]"
                        checked={active}
                        onChange={() => setDecScenarioIds((prev) => (active ? prev.filter((id) => id !== s.id) : [...prev, s.id]))}
                      />
                      <span className="flex-1 font-medium text-ink">{s.name}</span>
                      <span className="tnum text-[11.5px] text-muted">NPV {fmtUsdM(resultForScenario(s, state.projects).npv)}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </fieldset>
          <Field label="Initial priority weighting" htmlFor="dec-mode" hint={PRIORITY_PRESETS[decMode].description + '. Weights can be adjusted further inside the decision.'}>
            <select id="dec-mode" className="input" value={decMode} onChange={(e) => setDecMode(e.target.value as PriorityMode)}>
              {(Object.keys(PRIORITY_PRESETS) as PriorityMode[]).map((m) => (
                <option key={m} value={m}>
                  {PRIORITY_PRESETS[m].label}
                </option>
              ))}
            </select>
          </Field>
        </form>
      </Modal>
    </div>
  );
}

function Stat({ label, value, note, tone }: { label: string; value: string; note: string; tone?: 'teal' | 'amber' }) {
  return (
    <div className="rounded-xl border border-line bg-panel2 px-3 py-2.5">
      <p className="kicker">{label}</p>
      <p className={clsx('tnum mt-0.5 text-[18px] font-semibold leading-tight', tone === 'teal' ? 'text-teal' : tone === 'amber' ? 'text-amber' : 'text-ink')}>{value}</p>
      <p className="mt-0.5 text-[11px] leading-snug text-muted">{note}</p>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-panel2 px-2.5 py-2">
      <p className="kicker">{label}</p>
      <p className="tnum mt-0.5 text-[13px] font-semibold text-ink">{value}</p>
    </div>
  );
}

function AssumptionRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-line/70 py-1.5 text-[12.5px]">
      <dt className="text-muted">{label}</dt>
      <dd className="tnum text-right font-medium text-ink">{value}</dd>
    </div>
  );
}
