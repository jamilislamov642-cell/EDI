import { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  ChevronDown,
  ChevronRight,
  Compass,
  Info,
  Menu,
  MessageSquareText,
  Moon,
  RotateCcw,
  Search,
  Sun,
  X,
  Zap,
} from 'lucide-react';
import clsx from 'clsx';
import { useApp } from '@/store/AppStore';
import { useUiPrefs } from '@/store/UiPrefs';
import { DEMO_PRODUCT_NOTICE, NAV_GROUPS, PERSONA_META, PERSONA_ORDER, isNavActive, resolvePage } from '@/components/nav';
import { Badge, ConfirmDialog, Dot, Tip } from '@/components/ui';
import { CommandPalette } from '@/components/CommandPalette';
import { AssistantPanel } from '@/components/AssistantPanel';
import { EvidenceDrawer } from '@/components/EvidenceDrawer';
import { Toasts } from '@/components/Toasts';
import { useTour } from '@/components/GuidedDemo';
import { HORIZON_OPTIONS } from '@/domain/regions';
import { SNAPSHOT_DATE } from '@/domain/bpFacts';
import { fmtDate, fmtRelativeTime } from '@/domain/format';
import type { PersonaId } from '@/types/models';

export function AppShell() {
  const { state, setPersona, setTheme, resetWorkspace, toast, openAssistant } = useApp();
  const { horizon, setHorizon } = useUiPrefs();
  const { start: startTour } = useTour();
  const location = useLocation();
  const navigate = useNavigate();

  const [mobileNav, setMobileNav] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  const page = useMemo(() => resolvePage(location.pathname, state), [location.pathname, state]);
  const persona = PERSONA_META[state.persona];
  const inReview = state.decisions.filter((d) => d.status === 'In review').length;

  const sourceHealth = useMemo(() => {
    const degraded = state.sources.filter((s) => s.status === 'stale' || s.status === 'unavailable').length;
    return { total: state.sources.length, degraded };
  }, [state.sources]);

  const notifications = useMemo(() => {
    const review = state.decisions.filter((d) => d.status === 'In review');
    const stale = state.sources.filter((s) => s.status === 'stale' || s.status === 'unavailable');
    const items: { id: string; title: string; detail: string; route: string; tone: 'amber' | 'rose' | 'sky' | 'teal' }[] = [];
    if (review.length > 0) {
      items.push({
        id: 'notif-review',
        title: `${review.length} decision${review.length === 1 ? '' : 's'} awaiting review`,
        detail: review.map((d) => d.id.toUpperCase()).join(', '),
        route: '/decisions',
        tone: 'amber',
      });
    }
    if (stale.length > 0) {
      items.push({
        id: 'notif-stale',
        title: `${stale.length} data source${stale.length === 1 ? '' : 's'} need attention`,
        detail: stale.map((s) => s.name).join(', '),
        route: '/sources',
        tone: 'amber',
      });
    }
    for (const a of state.activities.slice(0, 4)) {
      items.push({
        id: `notif-${a.id}`,
        title: a.summary,
        detail: `${PERSONA_META[a.persona]?.label ?? a.persona} · ${fmtRelativeTime(a.timestamp)}`,
        route: a.entityType === 'project' ? `/portfolio/${a.entityId}` : a.entityType === 'scenario' ? `/scenario-lab/${a.entityId}` : a.entityType === 'decision' ? `/decisions/${a.entityId}` : '/activity',
        tone: 'sky',
      });
    }
    return items;
  }, [state.decisions, state.sources, state.activities]);

  // Global Ctrl/Cmd+K.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Close transient menus on route change.
  useEffect(() => {
    setMobileNav(false);
    setNotifOpen(false);
    setProfileOpen(false);
  }, [location.pathname, location.search]);

  // Click outside to close dropdowns.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  function handlePersona(id: PersonaId) {
    if (id === state.persona) return;
    setPersona(id);
    toast(`Switched to ${PERSONA_META[id].label} view — default widgets and recommended actions updated.`, 'info');
  }

  function handleReset() {
    resetWorkspace();
    setResetOpen(false);
    toast('Demo workspace reset to the seeded baseline.', 'success');
    navigate('/');
  }

  const sidebar = (onNavigate?: () => void) => (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 px-4 pb-3 pt-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-lime text-limeink shadow-sm">
          <Zap size={18} strokeWidth={2.4} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[12.5px] font-bold leading-[1.15] tracking-tight text-ink">Energy Decision Intelligence</p>
          <p className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-faint">EDI · conceptual prototype</p>
        </div>
        <Tip
          side="right"
          wide
          content={<span className="block max-w-[240px] leading-snug">{DEMO_PRODUCT_NOTICE}</span>}
        >
          <span className="rounded-md p-1 text-faint hover:bg-panel2 hover:text-ink" aria-label="About this prototype" tabIndex={0}>
            <Info size={14} />
          </span>
        </Tip>
      </div>

      <nav className="flex-1 space-y-4 overflow-y-auto px-3 pb-3 pt-1" aria-label="Primary">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <p className="kicker px-2 pb-1.5">{group.label}</p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = isNavActive(item, location.pathname);
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.to === '/'}
                      onClick={onNavigate}
                      aria-current={active ? 'page' : undefined}
                      className={clsx(
                        'group relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[12.5px] font-medium transition-colors',
                        active ? 'bg-[var(--c-lime-soft)] text-ink' : 'text-muted hover:bg-panel2 hover:text-ink',
                      )}
                    >
                      <span className={clsx('shrink-0 transition-colors', active ? 'text-lime' : 'text-faint group-hover:text-muted')}>{item.icon}</span>
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {item.to === '/decisions' && inReview > 0 ? (
                        <span className="tnum rounded-full bg-[var(--c-amber-soft)] px-1.5 py-0.5 text-[10.5px] font-semibold text-amber">{inReview}</span>
                      ) : null}
                      {active ? <span className="absolute inset-y-1.5 left-0 w-[3px] rounded-r bg-lime" aria-hidden="true" /> : null}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="space-y-2.5 border-t border-line px-3 py-3">
        <div>
          <label htmlFor={onNavigate ? 'persona-mobile' : 'persona-desktop'} className="kicker mb-1 block">
            Active persona
          </label>
          <select
            id={onNavigate ? 'persona-mobile' : 'persona-desktop'}
            className="input h-9 w-full !text-[12.5px] font-medium"
            value={state.persona}
            onChange={(e) => handlePersona(e.target.value as PersonaId)}
          >
            {PERSONA_ORDER.map((id) => (
              <option key={id} value={id}>
                {PERSONA_META[id].label}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-[11px] leading-snug text-faint">{persona.description}</p>
        </div>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setTheme(state.theme === 'dark' ? 'light' : 'dark')}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-line bg-panel2 px-2.5 py-1.5 text-[11.5px] font-medium text-muted transition-colors hover:border-linestrong hover:text-ink"
            aria-label={`Switch to ${state.theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            {state.theme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
            {state.theme === 'dark' ? 'Light mode' : 'Dark mode'}
          </button>
        </div>

        <div className="rounded-lg border border-line bg-panel2 px-2.5 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink">
              <Dot tone="lime" />
              Demo workspace
            </span>
            <button
              type="button"
              onClick={() => setResetOpen(true)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-muted transition-colors hover:text-rose"
            >
              <RotateCcw size={11} />
              Reset
            </button>
          </div>
          <p className="mt-1 text-[10.5px] leading-snug text-faint">
            Synthetic data · saved locally{state.lastSavedAt ? ` · ${fmtRelativeTime(state.lastSavedAt)}` : ''}
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen w-full bg-bg text-ink">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[120] focus:rounded-lg focus:bg-lime focus:px-3 focus:py-2 focus:text-[13px] focus:font-semibold focus:text-limeink">
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="no-print sticky top-0 hidden h-screen w-[250px] shrink-0 flex-col border-r border-line bg-panel lg:flex">{sidebar()}</aside>

      {/* Mobile nav overlay */}
      {mobileNav ? (
        <div className="no-print fixed inset-0 z-[85] lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-black/60" onClick={() => setMobileNav(false)} aria-hidden="true" />
          <div className="fade-in absolute inset-y-0 left-0 w-[276px] max-w-[86vw] overflow-y-auto border-r border-line bg-panel shadow-2xl">
            <button
              type="button"
              onClick={() => setMobileNav(false)}
              aria-label="Close navigation"
              className="absolute right-2.5 top-3.5 rounded-md p-1.5 text-faint hover:bg-panel2 hover:text-ink"
            >
              <X size={16} />
            </button>
            {sidebar(() => setMobileNav(false))}
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="no-print sticky top-0 z-40 flex h-[56px] items-center gap-2 border-b border-line bg-bg/90 px-3 backdrop-blur-md sm:gap-3 sm:px-5">
          <button
            type="button"
            onClick={() => setMobileNav(true)}
            className="rounded-lg border border-line bg-panel2 p-2 text-muted hover:text-ink lg:hidden"
            aria-label="Open navigation"
          >
            <Menu size={16} />
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[10.5px] text-faint">
              {page.crumbs.map((c, i) => (
                <span key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-1.5">
                  {i > 0 ? <ChevronRight size={10} className="shrink-0" /> : null}
                  {c.to ? (
                    <button type="button" onClick={() => navigate(c.to as string)} className="truncate hover:text-ink hover:underline">
                      {c.label}
                    </button>
                  ) : (
                    <span className={clsx('truncate', i === page.crumbs.length - 1 && 'text-muted')}>{c.label}</span>
                  )}
                </span>
              ))}
            </div>
            <h1 className="truncate text-[14.5px] font-semibold leading-tight text-ink">{page.title}</h1>
          </div>

          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="hidden h-9 items-center gap-2 rounded-lg border border-line bg-panel px-3 text-[12.5px] text-faint transition-colors hover:border-linestrong hover:text-muted md:flex md:w-[230px] xl:w-[280px]"
            aria-label="Open global search"
          >
            <Search size={14} />
            <span className="flex-1 text-left">Search EDI…</span>
            <kbd className="rounded border border-line bg-panel2 px-1.5 py-0.5 font-sans text-[10.5px]">⌘K</kbd>
          </button>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="rounded-lg border border-line bg-panel p-2 text-muted hover:text-ink md:hidden"
            aria-label="Open global search"
          >
            <Search size={15} />
          </button>

          <Tip side="bottom" content="Reporting horizon used by demand outlooks, charts and reports">
            <label className="hidden items-center gap-1.5 xl:flex">
              <span className="sr-only">Horizon year</span>
              <select
                className="input h-9 !w-auto !py-0 !text-[12px] font-medium"
                value={horizon}
                onChange={(e) => setHorizon(Number(e.target.value))}
                aria-label="Horizon year"
              >
                {HORIZON_OPTIONS.map((y) => (
                  <option key={y} value={y}>
                    Horizon {y}
                  </option>
                ))}
              </select>
            </label>
          </Tip>

          <NavLink
            to="/sources"
            className="hidden h-9 items-center gap-2 rounded-lg border border-line bg-panel px-2.5 text-[11.5px] font-medium text-muted transition-colors hover:border-linestrong hover:text-ink sm:flex"
            aria-label={`Data status: ${sourceHealth.total} sources, snapshot as at ${fmtDate(SNAPSHOT_DATE)}`}
          >
            <Dot tone={sourceHealth.degraded > 0 ? 'amber' : 'teal'} pulse={sourceHealth.degraded > 0} />
            <span className="hidden lg:inline">
              Snapshot <span className="tnum text-ink">{fmtDate(SNAPSHOT_DATE)}</span>
            </span>
            <span className="lg:hidden">Data</span>
            {sourceHealth.degraded > 0 ? <Badge tone="amber">{sourceHealth.degraded} need review</Badge> : null}
          </NavLink>

          {/* Notifications */}
          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => {
                setNotifOpen((v) => !v);
                setProfileOpen(false);
              }}
              className="relative rounded-lg border border-line bg-panel p-2 text-muted transition-colors hover:text-ink"
              aria-label={`Notifications (${notifications.length})`}
              aria-expanded={notifOpen}
              aria-haspopup="menu"
            >
              <Bell size={15} />
              {inReview > 0 ? (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-lime px-1 text-[9.5px] font-bold text-limeink">
                  {inReview}
                </span>
              ) : null}
            </button>
            {notifOpen ? (
              <div className="fade-in absolute right-0 top-[calc(100%+8px)] z-50 w-[min(340px,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-linestrong bg-panel3 shadow-2xl" role="menu" aria-label="Notifications">
                <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
                  <p className="text-[12.5px] font-semibold text-ink">Notifications</p>
                  <span className="text-[11px] text-faint">Derived from workspace state</span>
                </div>
                <ul className="max-h-[340px] overflow-y-auto p-1.5">
                  {notifications.map((n) => (
                    <li key={n.id}>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setNotifOpen(false);
                          navigate(n.route);
                        }}
                        className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-panel2"
                      >
                        <span className="mt-1.5 shrink-0">
                          <Dot tone={n.tone} />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[12px] font-medium leading-snug text-ink">{n.title}</span>
                          <span className="mt-0.5 block truncate text-[11px] text-muted">{n.detail}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="border-t border-line px-3 py-2">
                  <button
                    type="button"
                    className="text-[11.5px] font-medium text-lime hover:underline"
                    onClick={() => {
                      setNotifOpen(false);
                      navigate('/activity');
                    }}
                  >
                    View all activity →
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          {/* Profile menu */}
          <div className="relative" ref={profileRef}>
            <button
              type="button"
              onClick={() => {
                setProfileOpen((v) => !v);
                setNotifOpen(false);
              }}
              className="flex h-9 items-center gap-1.5 rounded-lg border border-line bg-panel pl-1 pr-2 text-muted transition-colors hover:border-linestrong hover:text-ink"
              aria-label="Profile and workspace menu"
              aria-expanded={profileOpen}
              aria-haspopup="menu"
            >
              <span className="tnum flex h-7 w-7 items-center justify-center rounded-md bg-[var(--c-lime-soft)] text-[10.5px] font-bold text-lime">{persona.initials}</span>
              <span className="hidden text-[11.5px] font-medium text-ink sm:inline">{persona.shortLabel}</span>
              <ChevronDown size={12} />
            </button>
            {profileOpen ? (
              <div className="fade-in absolute right-0 top-[calc(100%+8px)] z-50 w-[min(300px,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-linestrong bg-panel3 shadow-2xl" role="menu" aria-label="Profile menu">
                <div className="border-b border-line px-3.5 py-3">
                  <p className="text-[12.5px] font-semibold text-ink">{persona.label} persona</p>
                  <p className="mt-0.5 text-[11.5px] leading-snug text-muted">{persona.description}</p>
                  <div className="mt-2 grid grid-cols-3 gap-1">
                    {PERSONA_ORDER.map((id) => (
                      <button
                        key={id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={state.persona === id}
                        onClick={() => handlePersona(id)}
                        className={clsx(
                          'rounded-md border px-1.5 py-1 text-[11px] font-medium transition-colors',
                          state.persona === id ? 'border-lime/60 bg-[var(--c-lime-soft)] text-lime' : 'border-line bg-panel text-muted hover:text-ink',
                        )}
                      >
                        {PERSONA_META[id].shortLabel}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="p-1.5">
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[12.5px] text-muted hover:bg-panel2 hover:text-ink"
                    onClick={() => {
                      setProfileOpen(false);
                      navigate(persona.homeRoute);
                    }}
                  >
                    <Compass size={14} /> Go to {persona.label} home ({persona.homeLabel})
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[12.5px] text-muted hover:bg-panel2 hover:text-ink"
                    onClick={() => {
                      setProfileOpen(false);
                      openAssistant();
                    }}
                  >
                    <MessageSquareText size={14} /> Ask the Energy Analyst
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[12.5px] text-muted hover:bg-panel2 hover:text-ink"
                    onClick={() => {
                      setProfileOpen(false);
                      setTheme(state.theme === 'dark' ? 'light' : 'dark');
                    }}
                  >
                    {state.theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />} Switch to {state.theme === 'dark' ? 'light' : 'dark'} mode
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[12.5px] text-muted hover:bg-panel2 hover:text-ink"
                    onClick={() => {
                      setProfileOpen(false);
                      startTour('portfolio');
                    }}
                  >
                    <Compass size={14} /> Guided demo · Portfolio workflow (3 min)
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[12.5px] text-muted hover:bg-panel2 hover:text-ink"
                    onClick={() => {
                      setProfileOpen(false);
                      startTour('bp');
                    }}
                  >
                    <Compass size={14} /> Guided demo · BP intelligence (5 min)
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[12.5px] text-rose/90 hover:bg-panel2 hover:text-rose"
                    onClick={() => {
                      setProfileOpen(false);
                      setResetOpen(true);
                    }}
                  >
                    <RotateCcw size={14} /> Reset demo workspace…
                  </button>
                </div>
                <p className="border-t border-line px-3.5 py-2.5 text-[10.5px] leading-snug text-faint">{DEMO_PRODUCT_NOTICE}</p>
              </div>
            ) : null}
          </div>
        </header>

        <main id="main-content" className="print-area min-w-0 flex-1 px-3 py-4 sm:px-5 sm:py-5">
          <Outlet />
        </main>

        <footer className="no-print border-t border-line px-5 py-3 text-[10.5px] leading-snug text-faint">
          {DEMO_PRODUCT_NOTICE} · Market data feed unavailable — no spot prices are shown.
        </footer>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <AssistantPanel />
      <EvidenceDrawer />
      <Toasts />

      <ConfirmDialog
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        onConfirm={handleReset}
        title="Reset demo workspace?"
        body={
          <span>
            This restores the seeded demonstration portfolio (25 projects, 14 scenarios, 5 decisions), clears your edits, imported facts and activity history, and returns
            to the Executive persona. Verified public BP facts are reloaded from the bundled snapshot. This cannot be undone.
          </span>
        }
        confirmLabel="Reset workspace"
        tone="danger"
      />
    </div>
  );
}
