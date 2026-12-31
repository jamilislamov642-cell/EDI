import type { ReactNode } from 'react';
import {
  Activity,
  BarChart3,
  Calculator,
  ClipboardCheck,
  Compass,
  FileBarChart2,
  FlaskConical,
  Globe2,
  Gauge,
  Database,
  Landmark,
  Layers,
  LineChart,
  Target,
} from 'lucide-react';
import type { PersonaId } from '@/types/models';
import type { AppState } from '@/store/types';

export interface NavItem {
  to: string;
  label: string;
  shortLabel?: string;
  icon: ReactNode;
  /** Extra path prefixes that should mark this item active. */
  also?: string[];
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { to: '/', label: 'Command Center', icon: <Gauge size={16} /> },
      { to: '/intelligence', label: 'Global Intelligence', icon: <Globe2 size={16} />, also: ['/intelligence'] },
    ],
  },
  {
    label: 'Evaluate',
    items: [
      { to: '/strategy', label: 'Strategy Intelligence', icon: <Target size={16} /> },
      { to: '/market', label: 'Market Intelligence', icon: <LineChart size={16} /> },
      { to: '/portfolio', label: 'Portfolio', icon: <Layers size={16} />, also: ['/portfolio'] },
      { to: '/scenario-lab', label: 'Scenario Lab', icon: <FlaskConical size={16} />, also: ['/scenario-lab'] },
      { to: '/decisions', label: 'Decision Studio', icon: <ClipboardCheck size={16} />, also: ['/decisions'] },
      { to: '/decision-lab', label: 'BP Financial Decision Lab', shortLabel: 'BP Decision Lab', icon: <Landmark size={16} /> },
    ],
  },
  {
    label: 'Sustainability & reporting',
    items: [
      { to: '/emissions', label: 'Emissions', icon: <BarChart3 size={16} /> },
      { to: '/reports', label: 'Reports', icon: <FileBarChart2 size={16} /> },
    ],
  },
  {
    label: 'Data',
    items: [
      { to: '/sources', label: 'Data Sources', icon: <Database size={16} /> },
      { to: '/activity', label: 'Activity', icon: <Activity size={16} /> },
    ],
  },
];

export interface PersonaMeta {
  label: string;
  shortLabel: string;
  initials: string;
  description: string;
  homeRoute: string;
  homeLabel: string;
}

export const PERSONA_META: Record<PersonaId, PersonaMeta> = {
  executive: {
    label: 'Executive',
    shortLabel: 'Exec',
    initials: 'EX',
    description: 'Board-level view: verified BP headlines, portfolio value and decisions awaiting review.',
    homeRoute: '/',
    homeLabel: 'Command Center',
  },
  analyst: {
    label: 'Analyst',
    shortLabel: 'Analyst',
    initials: 'AN',
    description: 'Deep-dive view: assumptions, sensitivities, scenario comparison and emissions analytics.',
    homeRoute: '/scenario-lab',
    homeLabel: 'Scenario Lab',
  },
  'project-manager': {
    label: 'Project Manager',
    shortLabel: 'PM',
    initials: 'PM',
    description: 'Delivery view: project pipeline, risks, milestones and the decision review workflow.',
    homeRoute: '/portfolio',
    homeLabel: 'Portfolio',
  },
};

export const PERSONA_ORDER: PersonaId[] = ['executive', 'analyst', 'project-manager'];

export interface Crumb {
  label: string;
  to?: string;
}

export interface PageInfo {
  title: string;
  crumbs: Crumb[];
}

const SECTION_LABELS: Record<string, string> = {
  portfolio: 'Portfolio',
  'scenario-lab': 'Scenario Lab',
  decisions: 'Decision Studio',
};

/** Resolve the top-bar title and breadcrumb for any route, including detail pages. */
export function resolvePage(pathname: string, state: AppState): PageInfo {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length === 0) {
    return { title: 'Command Center', crumbs: [{ label: 'Command Center' }] };
  }
  const [root, child] = parts;
  if (root === 'intelligence') return { title: 'Global Intelligence', crumbs: [{ label: 'Global Intelligence' }] };
  if (root === 'strategy') return { title: 'Strategy Intelligence', crumbs: [{ label: 'Strategy Intelligence' }] };
  if (root === 'market') return { title: 'Market Intelligence', crumbs: [{ label: 'Market Intelligence' }] };
  if (root === 'decision-lab') return { title: 'BP Financial Decision Lab', crumbs: [{ label: 'BP Financial Decision Lab' }] };
  if (root === 'emissions') return { title: 'Emissions', crumbs: [{ label: 'Emissions' }] };
  if (root === 'reports') return { title: 'Reports', crumbs: [{ label: 'Reports' }] };
  if (root === 'activity') return { title: 'Activity', crumbs: [{ label: 'Activity' }] };
  if (root === 'sources') return { title: 'Data Sources', crumbs: [{ label: 'Data Sources' }] };

  if (root === 'portfolio') {
    if (!child) return { title: 'Portfolio', crumbs: [{ label: 'Portfolio' }] };
    const p = state.projects.find((x) => x.id === child);
    return {
      title: p ? p.name : 'Project not found',
      crumbs: [{ label: 'Portfolio', to: '/portfolio' }, { label: p ? p.name : child }],
    };
  }
  if (root === 'scenario-lab') {
    if (!child) return { title: 'Scenario Lab', crumbs: [{ label: 'Scenario Lab' }] };
    if (child === 'compare') return { title: 'Scenario Comparison', crumbs: [{ label: 'Scenario Lab', to: '/scenario-lab' }, { label: 'Compare' }] };
    const s = state.scenarios.find((x) => x.id === child);
    return {
      title: s ? s.name : 'Scenario not found',
      crumbs: [{ label: 'Scenario Lab', to: '/scenario-lab' }, { label: s ? s.name : child }],
    };
  }
  if (root === 'decisions') {
    if (!child) return { title: 'Decision Studio', crumbs: [{ label: 'Decision Studio' }] };
    const d = state.decisions.find((x) => x.id === child);
    return {
      title: d ? d.title : 'Decision not found',
      crumbs: [{ label: 'Decision Studio', to: '/decisions' }, { label: d ? d.id.toUpperCase() : child }],
    };
  }
  if (SECTION_LABELS[root]) return { title: SECTION_LABELS[root], crumbs: [{ label: SECTION_LABELS[root] }] };
  return { title: 'Command Center', crumbs: [{ label: 'Command Center' }] };
}

export function isNavActive(item: NavItem, pathname: string): boolean {
  if (item.to === '/') return pathname === '/';
  const prefixes = [item.to, ...(item.also ?? [])];
  return prefixes.some((p) => pathname === p || pathname.startsWith(p + '/'));
}

export const DEMO_PRODUCT_NOTICE =
  'Independent conceptual prototype using public BP disclosures and explicitly labeled simulations. No BP endorsement or internal-system access.';
