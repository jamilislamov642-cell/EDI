import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Building2,
  CornerDownLeft,
  Database,
  FlaskConical,
  MapPin,
  MessageSquareText,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import clsx from 'clsx';
import { useApp } from '@/store/AppStore';
import { NAV_GROUPS } from '@/components/nav';
import { PUBLIC_ASSETS, provenanceOfFact, sourceById } from '@/domain/bpFacts';
import { factValueText } from '@/domain/factFormat';
import { ProvenanceBadge } from '@/components/ui';

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  sub: string;
  icon: React.ReactNode;
  run: () => void;
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, openAssistant, openEvidence } = useApp();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActive(0);
      const t = window.setTimeout(() => inputRef.current?.focus(), 20);
      return () => window.clearTimeout(t);
    }
  }, [open]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const match = (...fields: string[]) => {
      if (tokens.length === 0) return true;
      const hay = fields.join(' ').toLowerCase();
      return tokens.every((t) => hay.includes(t));
    };

    const result: { label: string; items: PaletteItem[] }[] = [];
    const go = (route: string) => () => {
      onClose();
      navigate(route);
    };

    const actions: PaletteItem[] = [
      {
        id: 'act-assistant',
        group: 'Actions',
        label: 'Ask the Energy Analyst',
        sub: 'Open the local Q&A drawer',
        icon: <MessageSquareText size={14} />,
        run: () => {
          onClose();
          openAssistant();
        },
      },
    ].filter((i) => match(i.label, i.sub));
    if (actions.length) result.push({ label: 'Actions', items: actions.slice(0, 4) });

    const nav: PaletteItem[] = NAV_GROUPS.flatMap((g) => g.items).map((item) => ({
      id: `nav-${item.to}`,
      group: 'Navigate',
      label: item.label,
      sub: item.to,
      icon: item.icon,
      run: go(item.to),
    }));
    const navFiltered = nav.filter((i) => match(i.label, i.sub));
    if (navFiltered.length) result.push({ label: 'Navigate', items: navFiltered.slice(0, q ? 6 : 4) });

    if (q) {
      const projects: PaletteItem[] = state.projects
        .filter((p) => match(p.name, p.id, p.region, p.assetType, p.country, p.status, 'project'))
        .slice(0, 6)
        .map((p) => ({
          id: `proj-${p.id}`,
          group: 'Demonstration projects',
          label: p.name,
          sub: `${p.id.toUpperCase()} · ${p.assetType} · ${p.region} · synthetic demo data`,
          icon: <Building2 size={14} />,
          run: go(`/portfolio/${p.id}`),
        }));
      if (projects.length) result.push({ label: 'Demonstration projects', items: projects });

      const scenarios: PaletteItem[] = state.scenarios
        .filter((s) => match(s.name, s.id, s.description, s.projectId, 'scenario'))
        .slice(0, 6)
        .map((s) => {
          const project = state.projects.find((p) => p.id === s.projectId);
          return {
            id: `scen-${s.id}`,
            group: 'Demonstration scenarios',
            label: s.name,
            sub: `${s.id.toUpperCase()} · ${project?.name ?? 'portfolio'} · ${s.isDemoPreset ? 'template' : 'user scenario'}`,
            icon: <FlaskConical size={14} />,
            run: go(`/scenario-lab/${s.id}`),
          };
        });
      if (scenarios.length) result.push({ label: 'Demonstration scenarios', items: scenarios });

      const decisions: PaletteItem[] = state.decisions
        .filter((d) => match(d.title, d.id, d.status, d.businessQuestion, 'decision'))
        .slice(0, 5)
        .map((d) => ({
          id: `dec-${d.id}`,
          group: 'Decisions',
          label: d.title,
          sub: `${d.id.toUpperCase()} · ${d.status}`,
          icon: <ShieldCheck size={14} />,
          run: go(`/decisions/${d.id}`),
        }));
      if (decisions.length) result.push({ label: 'Decisions', items: decisions });

      const assets: PaletteItem[] = PUBLIC_ASSETS.filter((a) => match(a.name, a.countryOrRegion, a.assetType, a.ownership, a.operatedBy ?? '', 'public asset bp'))
        .slice(0, 6)
        .map((a) => ({
          id: `asset-${a.id}`,
          group: 'Public BP assets',
          label: a.name,
          sub: `${a.countryOrRegion} · ${a.assetType} · public registry`,
          icon: <MapPin size={14} />,
          run: go(`/?map=public&asset=${encodeURIComponent(a.id)}`),
        }));
      if (assets.length) result.push({ label: 'Public BP assets', items: assets });

      const facts = state.facts
        .filter((f) => match(f.metricName, f.periodLabel, f.value !== null ? factValueText(f) : '', f.id, 'fact'))
        .slice(0, 6)
        .map((f) => ({
          id: `fact-${f.id}`,
          group: 'Verified public facts',
          label: f.metricName,
          sub: `${f.periodLabel} · ${factValueText(f)}`,
          icon: <Database size={14} />,
          run: () => {
            onClose();
            openEvidence({ sourceId: f.sourceId, title: sourceById(f.sourceId)?.name ?? f.sourceId, section: f.metricName, period: f.periodLabel, quote: `${factValueText(f)} — ${f.periodLabel}` });
          },
        }));
      if (facts.length) result.push({ label: 'Verified public facts', items: facts });

      if (result.length === 0) {
        result.push({
          label: 'No matches',
          items: [
            {
              id: 'none',
              group: 'none',
              label: 'Nothing found in the loaded workspace',
              sub: 'Try a project name, scenario, asset, metric or page title.',
              icon: <Search size={14} />,
              run: () => undefined,
            },
          ],
        });
      }
    }
    return result;
  }, [query, state.projects, state.scenarios, state.decisions, state.facts, onClose, navigate, openAssistant, openEvidence]);

  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const safeActive = Math.min(active, Math.max(0, flat.length - 1));

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${safeActive}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [safeActive, open]);

  if (!open) return null;

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (flat.length === 0 ? 0 : (a + 1) % flat.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (flat.length === 0 ? 0 : (a - 1 + flat.length) % flat.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      flat[safeActive]?.run();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  }

  let idx = -1;
  return (
    <div className="no-print fixed inset-0 z-[90] flex items-start justify-center px-3 pt-[10vh]" role="dialog" aria-modal="true" aria-label="Global search">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <div className="fade-in relative w-full max-w-[640px] overflow-hidden rounded-2xl border border-linestrong bg-panel3 shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
          <Search size={16} className="shrink-0 text-faint" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            className="w-full border-0 bg-transparent text-[14px] text-ink outline-none placeholder:text-faint"
            placeholder="Search pages, projects, scenarios, decisions, public assets, facts…"
            aria-label="Search EDI"
            aria-controls="palette-results"
            autoComplete="off"
          />
          <button type="button" onClick={onClose} className="rounded-md p-1 text-faint hover:bg-panel2 hover:text-ink" aria-label="Close search">
            <X size={15} />
          </button>
        </div>

        <div ref={listRef} id="palette-results" className="max-h-[56vh] overflow-y-auto px-2 py-2" role="listbox" aria-label="Search results">
          {groups.map((g) => (
            <div key={g.label} className="mb-1.5">
              <p className="kicker px-2 pb-1 pt-1.5">{g.label}</p>
              <div className="space-y-0.5">
                {g.items.map((item) => {
                  idx += 1;
                  const i = idx;
                  const isActive = i === safeActive;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      data-idx={i}
                      onMouseMove={() => setActive(i)}
                      onClick={item.run}
                      className={clsx(
                        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                        isActive ? 'bg-[var(--c-lime-soft)]' : 'hover:bg-panel2',
                      )}
                    >
                      <span className={clsx('shrink-0', isActive ? 'text-lime' : 'text-faint')}>{item.icon}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                          <span className="truncate">{item.label}</span>
                          {item.id.startsWith('fact-') ? (
                            <ProvenanceBadge kind={provenanceOfFact(state.facts.find((f) => `fact-${f.id}` === item.id) ?? { value: null, factType: 'actual' })} />
                          ) : null}
                        </span>
                        <span className="block truncate text-[11.5px] text-muted">{item.sub}</span>
                      </span>
                      {isActive ? <CornerDownLeft size={13} className="shrink-0 text-lime" /> : <ArrowRight size={13} className="shrink-0 text-transparent" />}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-line bg-panel2 px-4 py-2 text-[11px] text-faint">
          <span className="flex items-center gap-2">
            <kbd className="rounded border border-line bg-panel px-1.5 py-0.5 font-sans">↑</kbd>
            <kbd className="rounded border border-line bg-panel px-1.5 py-0.5 font-sans">↓</kbd>
            to navigate
            <kbd className="ml-1 rounded border border-line bg-panel px-1.5 py-0.5 font-sans">Enter</kbd>
            to open
            <kbd className="ml-1 rounded border border-line bg-panel px-1.5 py-0.5 font-sans">Esc</kbd>
            to close
          </span>
          <span>Searches loaded workspace only</span>
        </div>
      </div>
    </div>
  );
}
