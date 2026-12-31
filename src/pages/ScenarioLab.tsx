import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, BarChart3, Copy, Download, FlaskConical, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import { useApp } from '@/store/AppStore';
import { makeActivity, makeDuplicatedScenario, makeScenarioFromTemplate } from '@/store/factories';
import { Badge, Button, ConfirmDialog, EmptyState, Field, Modal } from '@/components/ui';
import { SectionCard } from '@/components/SectionCard';
import { TEMPLATE_META, resultForScenario } from '@/domain/seed';
import { downloadTextFile, scenariosCsv } from '@/domain/export';
import { fmtEmissions, fmtPrice, fmtUsdM } from '@/domain/format';
import type { Scenario, ScenarioTemplateKey } from '@/types/models';

const TEMPLATE_KEYS: ScenarioTemplateKey[] = ['base', 'high-demand', 'capital-cost-pressure', 'accelerated-decarbonization', 'low-energy-prices'];
const MAX_COMPARE = 4;

type TypeFilter = 'all' | 'preset' | 'user';

export default function ScenarioLab() {
  const { state, dispatch, getMeta, toast } = useApp();
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [newOpen, setNewOpen] = useState(false);
  const [newProjectId, setNewProjectId] = useState('p01');
  const [newTemplate, setNewTemplate] = useState<ScenarioTemplateKey>('base');
  const [newName, setNewName] = useState('');
  const [newError, setNewError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Scenario | null>(null);

  const projectById = useMemo(() => new Map(state.projects.map((p) => [p.id, p])), [state.projects]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = state.scenarios
      .map((s) => {
        const project = projectById.get(s.projectId);
        return { scenario: s, project, result: resultForScenario(s, state.projects) };
      })
      .filter(({ scenario, project }) => {
        if (projectFilter !== 'all' && scenario.projectId !== projectFilter) return false;
        if (typeFilter === 'preset' && !scenario.isDemoPreset) return false;
        if (typeFilter === 'user' && scenario.isDemoPreset) return false;
        if (q) {
          const hay = `${scenario.name} ${scenario.id} ${scenario.description} ${project?.name ?? ''} ${project?.region ?? ''}`.toLowerCase();
          if (!q.split(/\s+/).every((t) => hay.includes(t))) return false;
        }
        return true;
      });
    return list;
  }, [state.scenarios, state.projects, projectById, query, projectFilter, typeFilter]);

  const compareIds = state.compareIds.filter((id) => state.scenarios.some((s) => s.id === id));
  const filtersActive = query.trim() !== '' || projectFilter !== 'all' || typeFilter !== 'all';
  const userScenarioCount = state.scenarios.filter((s) => !s.isDemoPreset).length;

  function toggleCompare(id: string) {
    if (compareIds.includes(id)) {
      dispatch({ type: 'compare/set', ids: compareIds.filter((x) => x !== id) });
    } else if (compareIds.length >= MAX_COMPARE) {
      toast(`You can compare up to ${MAX_COMPARE} scenarios at once. Remove one first.`, 'warning');
    } else {
      dispatch({ type: 'compare/set', ids: [...compareIds, id] });
    }
  }

  function goCompare() {
    if (compareIds.length < 2) {
      toast('Select at least two scenarios to compare.', 'warning');
      return;
    }
    const meta = getMeta();
    const names = compareIds.map((id) => state.scenarios.find((s) => s.id === id)?.name ?? id);
    const activity = makeActivity(meta, state.activities, {
      type: 'scenario.compared',
      entityType: 'scenario',
      entityId: compareIds.join(','),
      entityLabel: `${compareIds.length} scenarios`,
      summary: `Prepared comparison of ${compareIds.length} scenarios: ${names.join(', ')}.`,
    });
    dispatch({ type: 'compare/set', ids: compareIds, activity });
    navigate(`/scenario-lab/compare?ids=${compareIds.join(',')}`);
  }

  function openNew() {
    setNewProjectId(state.projects.some((p) => p.id === 'p01') ? 'p01' : state.projects[0]?.id ?? '');
    setNewTemplate('base');
    setNewName('');
    setNewError(null);
    setNewOpen(true);
  }

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    const project = projectById.get(newProjectId);
    if (!project) {
      setNewError('Choose a project for the scenario.');
      return;
    }
    if (newName.trim() && newName.trim().length < 2) {
      setNewError('Scenario name must be at least 2 characters.');
      return;
    }
    try {
      const meta = getMeta();
      const { scenario, activity } = makeScenarioFromTemplate(meta, state.scenarios, state.activities, project, newTemplate, newName);
      dispatch({ type: 'scenario/create', scenario, activity });
      setNewOpen(false);
      toast(`Scenario “${scenario.name}” created for ${project.name}.`, 'success');
      navigate(`/scenario-lab/${scenario.id}`);
    } catch (err) {
      setNewError(err instanceof Error ? err.message : 'Could not create the scenario.');
    }
  }

  function handleDuplicate(s: Scenario) {
    try {
      const meta = getMeta();
      const { scenario, activity } = makeDuplicatedScenario(meta, state.scenarios, state.activities, s, state.projects);
      dispatch({ type: 'scenario/create', scenario, activity });
      toast(`Duplicated as “${scenario.name}”. Edit it freely — template presets stay protected.`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not duplicate the scenario.', 'error');
    }
  }

  function confirmDelete() {
    const s = deleteTarget;
    if (!s) return;
    if (s.isDemoPreset) {
      toast('Template presets are protected and cannot be deleted. Duplicate one to create an editable copy.', 'warning');
      setDeleteTarget(null);
      return;
    }
    const meta = getMeta();
    const project = projectById.get(s.projectId);
    const activity = makeActivity(meta, state.activities, {
      type: 'scenario.deleted',
      entityType: 'scenario',
      entityId: s.id,
      entityLabel: `${project?.name ?? 'Portfolio'} · ${s.name}`,
      summary: `Deleted user scenario “${s.name}” (${s.id.toUpperCase()}). Any decision links to it were removed and recommendations recalculated.`,
    });
    dispatch({ type: 'scenario/delete', scenarioId: s.id, activity });
    setDeleteTarget(null);
    toast(`Deleted “${s.name}”.`, 'success');
  }

  function exportCsv() {
    const list = rows.map((r) => r.scenario);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(`edi-scenarios-${stamp}.csv`, scenariosCsv(list, state.projects), 'text/csv');
    toast(`Exported ${list.length} scenario${list.length === 1 ? '' : 's'} with engine outputs to CSV.`, 'success');
  }

  return (
    <div className="space-y-4">
      <div className="card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="kicker flex items-center gap-1.5">
              <FlaskConical size={12} /> Scenario Lab <Badge tone="lime">DEMO DATA</Badge> <Badge tone="amber">MODEL OUTPUT</Badge>
            </p>
            <h2 className="section-title mt-1">Scenarios</h2>
            <p className="mt-0.5 max-w-3xl text-[12px] leading-snug text-muted">
              {state.scenarios.length} scenarios on demonstration projects: {state.scenarios.length - userScenarioCount} protected template presets and {userScenarioCount} editable user
              scenario{userScenarioCount === 1 ? '' : 's'}. Every result is computed live by the deterministic financial engine from the scenario’s assumptions.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="secondary" icon={<Download size={13} />} onClick={exportCsv} disabled={rows.length === 0}>
              Export CSV
            </Button>
            <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={openNew}>
              New scenario
            </Button>
          </div>
        </div>
      </div>

      {/* Compare bar */}
      <div className="card flex flex-wrap items-center justify-between gap-3 border-[var(--c-lime)]/25 p-3.5">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-ink">
            Compare scenarios <span className="tnum font-normal text-muted">({compareIds.length} of {MAX_COMPARE} selected)</span>
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {compareIds.length === 0 ? (
              <span className="text-[12px] text-muted">Tick the compare box on two to four rows below. Works best with scenarios for the same project.</span>
            ) : (
              compareIds.map((id) => {
                const s = state.scenarios.find((x) => x.id === id);
                return s ? (
                  <span key={id} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--c-lime)]/50 bg-[var(--c-lime-soft)] px-2 py-1 text-[12px] font-medium text-lime">
                    {s.name}
                    <button type="button" onClick={() => toggleCompare(id)} aria-label={`Remove ${s.name} from comparison`} className="rounded px-0.5 text-lime/80 hover:text-ink">
                      ×
                    </button>
                  </span>
                ) : null;
              })
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {compareIds.length > 0 ? (
            <Button size="sm" variant="ghost" onClick={() => dispatch({ type: 'compare/set', ids: [] })}>
              Clear
            </Button>
          ) : null}
          <Button size="sm" variant="primary" icon={<BarChart3 size={13} />} onClick={goCompare} disabled={compareIds.length < 2}>
            Compare selected <ArrowRight size={13} />
          </Button>
        </div>
      </div>

      <SectionCard
        title="All scenarios"
        subtitle="Select up to four scenarios to compare side by side. Template presets can be viewed, duplicated and compared but not edited or deleted."
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="relative">
              <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
              <label htmlFor="scenario-search" className="sr-only">
                Search scenarios
              </label>
              <input id="scenario-search" className="input h-8 w-[190px] !py-0 pl-8 !text-[12px]" placeholder="Search scenarios…" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
            </div>
            <label htmlFor="scenario-project" className="sr-only">
              Filter by project
            </label>
            <select id="scenario-project" className="input h-8 w-auto max-w-[190px] !py-0 !text-[12px]" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
              <option value="all">All projects</option>
              {state.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <label htmlFor="scenario-type" className="sr-only">
              Filter by scenario type
            </label>
            <select id="scenario-type" className="input h-8 w-auto !py-0 !text-[12px]" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as TypeFilter)}>
              <option value="all">All types</option>
              <option value="preset">Template presets</option>
              <option value="user">User scenarios</option>
            </select>
            {filtersActive ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setQuery('');
                  setProjectFilter('all');
                  setTypeFilter('all');
                }}
              >
                <RotateCcw size={12} /> Reset
              </button>
            ) : null}
          </div>
        }
      >
        {rows.length === 0 ? (
          <EmptyState
            icon={<Search size={18} />}
            title="No scenarios match these filters"
            body="Try a different search term, project or scenario type."
            action={
              <Button
                size="sm"
                variant="secondary"
                icon={<RotateCcw size={13} />}
                onClick={() => {
                  setQuery('');
                  setProjectFilter('all');
                  setTypeFilter('all');
                }}
              >
                Reset filters
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th scope="col" className="w-8">
                    <span className="sr-only">Compare</span>
                  </th>
                  <th scope="col">Scenario</th>
                  <th scope="col">Project</th>
                  <th scope="col">Type</th>
                  <th scope="col" className="text-right">Capital req.</th>
                  <th scope="col" className="text-right">NPV</th>
                  <th scope="col" className="text-right">Payback</th>
                  <th scope="col" className="text-right">Levelized cost</th>
                  <th scope="col" className="text-right">Lifetime emissions</th>
                  <th scope="col" className="text-right">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ scenario: s, project, result }) => {
                  const inCompare = compareIds.includes(s.id);
                  return (
                    <tr key={s.id} className={clsx(inCompare && 'bg-[var(--c-lime-soft)]/40')}>
                      <td>
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 accent-[var(--c-lime)]"
                          checked={inCompare}
                          onChange={() => toggleCompare(s.id)}
                          aria-label={`Include ${s.name} for ${project?.name ?? 'project'} in comparison`}
                          title={inCompare ? 'Remove from comparison' : 'Add to comparison'}
                        />
                      </td>
                      <td>
                        <Link to={`/scenario-lab/${s.id}`} className="block max-w-[260px] font-medium text-ink hover:text-lime hover:underline">
                          {s.name}
                        </Link>
                        <span className="block text-[11px] text-faint">
                          {s.id.toUpperCase()}
                          {s.templateKey ? ` · ${TEMPLATE_META[s.templateKey]?.name ?? s.templateKey}` : ''}
                        </span>
                      </td>
                      <td>
                        {project ? (
                          <Link to={`/portfolio/${project.id}`} className="text-[12.5px] text-ink hover:text-lime hover:underline">
                            {project.name}
                            <span className="block text-[11px] text-faint">
                              {project.id.toUpperCase()} · {project.region}
                            </span>
                          </Link>
                        ) : (
                          <span className="text-faint">Project missing</span>
                        )}
                      </td>
                      <td>
                        <Badge tone={s.isDemoPreset ? 'sky' : 'lime'}>{s.isDemoPreset ? 'Template preset' : 'User scenario'}</Badge>
                      </td>
                      <td className="tnum text-right">{fmtUsdM(result.capitalRequirement)}</td>
                      <td className={clsx('tnum text-right font-medium', result.npv >= 0 ? 'text-ink' : 'text-amber')}>{fmtUsdM(result.npv)}</td>
                      <td className="tnum whitespace-nowrap text-right text-muted">
                        {result.paybackPeriodYears === null ? <span className="text-amber">Not reached</span> : `${result.paybackPeriodYears} yrs`}
                      </td>
                      <td className="tnum whitespace-nowrap text-right text-muted">{result.levelizedCost === null ? 'n/a' : fmtPrice(result.levelizedCost, 'MWh')}</td>
                      <td className="tnum text-right">{fmtEmissions(result.lifetimeEmissions)}</td>
                      <td>
                        <div className="flex items-center justify-end gap-0.5">
                          <Link to={`/scenario-lab/${s.id}`} className="btn btn-ghost btn-sm">
                            Open
                          </Link>
                          <button type="button" className="btn btn-ghost btn-sm !px-2" onClick={() => handleDuplicate(s)} title={`Duplicate ${s.name}`} aria-label={`Duplicate ${s.name}`}>
                            <Copy size={13} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm !px-2 text-muted hover:!text-rose disabled:cursor-not-allowed disabled:opacity-35"
                            onClick={() => setDeleteTarget(s)}
                            disabled={s.isDemoPreset}
                            title={s.isDemoPreset ? 'Template presets are protected — duplicate to edit or delete a copy' : `Delete ${s.name}`}
                            aria-label={s.isDemoPreset ? `${s.name} is a protected template preset and cannot be deleted` : `Delete ${s.name}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2.5 text-[11px] leading-snug text-faint">
          Showing {rows.length} of {state.scenarios.length} scenarios. “Not reached” means cumulative undiscounted cash flow never turns positive inside the analysis horizon. Levelized cost
          is only calculated for generation assets. All values are model estimates on synthetic data — not BP economics.
        </p>
      </SectionCard>

      {/* New scenario modal */}
      <Modal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="New scenario"
        description="Pick a demonstration project and a starting template. Templates adjust demand growth, price, capex, timing and carbon assumptions; everything can be edited afterwards."
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setNewOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="new-scenario-form">
              Create scenario
            </Button>
          </>
        }
      >
        <form id="new-scenario-form" className="space-y-3" onSubmit={handleCreate} noValidate>
          {newError ? (
            <p className="rounded-lg border border-[rgba(240,113,120,0.34)] bg-[var(--c-rose-soft)] px-3 py-2 text-[12px] text-rose" role="alert">
              {newError}
            </p>
          ) : null}
          <Field label="Project" htmlFor="ns-project">
            <select id="ns-project" className="input" value={newProjectId} onChange={(e) => setNewProjectId(e.target.value)}>
              {state.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id.toUpperCase()} · {p.name} ({p.assetType}, {p.region})
                </option>
              ))}
            </select>
          </Field>
          <fieldset>
            <legend className="label">Template</legend>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {TEMPLATE_KEYS.map((k) => {
                const active = newTemplate === k;
                return (
                  <label
                    key={k}
                    className={clsx(
                      'flex cursor-pointer items-start gap-2 rounded-xl border px-3 py-2 transition-colors',
                      active ? 'border-[var(--c-lime)]/60 bg-[var(--c-lime-soft)]' : 'border-line bg-panel2 hover:border-linestrong',
                    )}
                  >
                    <input type="radio" name="ns-template" className="mt-0.5 accent-[var(--c-lime)]" checked={active} onChange={() => setNewTemplate(k)} />
                    <span>
                      <span className="block text-[12.5px] font-medium text-ink">{TEMPLATE_META[k].name}</span>
                      <span className="block text-[11px] leading-snug text-muted">{TEMPLATE_META[k].tagline}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <Field label="Scenario name (optional)" htmlFor="ns-name" hint={`Leave blank to use “${TEMPLATE_META[newTemplate].name}”.`}>
            <input id="ns-name" className="input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={TEMPLATE_META[newTemplate].name} autoComplete="off" />
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        title="Delete user scenario"
        tone="danger"
        confirmLabel="Delete scenario"
        body={
          deleteTarget ? (
            <>
              <p>
                Delete <span className="font-semibold text-ink">“{deleteTarget.name}”</span> ({deleteTarget.id.toUpperCase()})? This removes the scenario and its modeled results
                from the workspace.
              </p>
              <p className="mt-2 text-[12px] text-faint">Any decision that links this scenario will have the link removed and its recommendation recalculated. This cannot be undone.</p>
            </>
          ) : null
        }
      />
    </div>
  );
}
