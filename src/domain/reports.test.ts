import { describe, expect, it } from 'vitest';
import { createInitialState } from '@/store/persistence';
import { REPORT_PRODUCT_NOTICE, REPORT_TYPES, buildReportDoc, reportTypeFromParam, type ReportType } from '@/domain/reports';

const state = createInitialState();
const AT = '2026-12-28T10:00:00.000Z';

const build = (type: ReportType, overrides: Partial<Parameters<typeof buildReportDoc>[0]> = {}) =>
  buildReportDoc({ type, preparedBy: 'executive', generatedAt: AT, ...overrides }, state);

describe('report generation — all six report types', () => {
  it('exposes exactly six report types', () => {
    expect(REPORT_TYPES.map((r) => r.type)).toEqual([
      'executive-brief',
      'portfolio-summary',
      'project-brief',
      'scenario-comparison',
      'emissions-assessment',
      'decision-review',
    ]);
  });

  for (const def of REPORT_TYPES) {
    it(`builds a complete, exportable "${def.shortName}" document`, () => {
      const doc = build(def.type);
      expect(doc.type).toBe(def.type);
      expect(doc.name).toBe(def.name);
      expect(doc.reference).toMatch(/^EDI-RPT-[A-Z-]+-2026-12-28$/);
      expect(doc.title.length).toBeGreaterThan(8);
      expect(doc.subtitle.length).toBeGreaterThan(10);
      expect(doc.generatedAt).toBe(AT);
      expect(doc.preparedBy).toBe('executive');
      expect(doc.preparedByLabel).toBe('Executive');
      expect(doc.notice).toBe(REPORT_PRODUCT_NOTICE);
      expect(doc.notice).toMatch(/Independent conceptual prototype/);
      expect(doc.kpis.length).toBeGreaterThanOrEqual(4);
      expect(doc.sections.length).toBeGreaterThanOrEqual(3);
      expect(doc.limitations.length).toBeGreaterThanOrEqual(3);
      expect(doc.limitations.join(' ')).toMatch(/synthetic|hypothetical|not a BP system/i);
      // Every section has an id, heading and some content.
      for (const s of doc.sections) {
        expect(s.id.length).toBeGreaterThan(0);
        expect(s.heading.length).toBeGreaterThan(3);
        const hasContent = Boolean(s.paragraphs?.length || s.bullets?.length || s.tables?.length || s.callout);
        expect(hasContent, `empty section ${s.id} in ${def.type}`).toBe(true);
        for (const t of s.tables ?? []) {
          expect(t.headers.length).toBeGreaterThan(1);
          for (const row of t.rows) expect(row.length).toBe(t.headers.length);
        }
      }
      for (const k of doc.kpis) {
        expect(k.label.length).toBeGreaterThan(1);
        expect(k.value.length).toBeGreaterThan(0);
      }
      // Real export artefacts.
      expect(doc.csv.filename).toMatch(new RegExp(`^edi-(bp-)?${def.type}-.*2026-12-28\\.csv$`));
      expect(doc.csv.content.length).toBeGreaterThan(20);
      expect(doc.csv.content).toContain('\r\n');
      const json = JSON.stringify(doc.json);
      expect(json.length).toBeGreaterThan(200);
      expect(doc.json.report).toBe(def.type);
      expect(doc.json.reference).toBe(doc.reference);
      expect(() => JSON.parse(json)).not.toThrow();
    });
  }
});

describe('BP executive brief', () => {
  const doc = build('executive-brief', { preparedBy: 'analyst' });

  it('cites verified Q3 2026 and FY 2025 performance with sources', () => {
    expect(doc.preparedByLabel).toBe('Analyst');
    const flat = JSON.stringify(doc);
    expect(flat).toContain('$8.46bn');
    expect(flat).toContain('$2.21bn');
    expect(flat).toContain('$14.83bn');
    expect(flat).toContain('$7.79bn');
    expect(flat).toContain('$13.87bn');
    expect(flat).toContain('34.3 MtCO2e');
    expect(doc.sections[0].tables?.[0].rows.some((r) => r[4] === 'BP_2026_Q3')).toBe(true);
    expect(doc.sources.some((s) => s.id === 'BP_2026_Q3')).toBe(true);
    expect(doc.sources.some((s) => s.id === 'BP_2025_AR')).toBe(true);
    expect(doc.sources.some((s) => s.id === 'BP_STRATEGY_2026')).toBe(true);
  });

  it('flags the ROACE definition change and lists the strategy targets', () => {
    const roace = doc.sections.find((s) => s.id === 'roace')!;
    expect(roace.callout?.tone).toBe('amber');
    expect(roace.callout?.title).toMatch(/non-comparable definitions/i);
    expect(roace.callout?.text).toMatch(/13\.9%/);
    expect(roace.callout?.text).toMatch(/11%/);
    expect(roace.callout?.text).toMatch(/>15% by 2030/);
    const strategy = doc.sections.find((s) => s.id === 'strategy')!;
    const bullets = (strategy.bullets ?? []).join(' | ');
    expect(bullets).toMatch(/45–50% reduction by 2030/);
    expect(bullets).toMatch(/at least 15%/);
    expect(bullets).toMatch(/90–100%|at least 4% per year/);
  });

  it('keeps hypothetical lab and demonstration portfolio content clearly separated', () => {
    const lab = doc.sections.find((s) => /Hypothetical/i.test(s.heading))!;
    expect(lab).toBeTruthy();
    const labText = JSON.stringify(lab);
    expect(lab.heading).toMatch(/Hypothetical/i);
    expect(labText).toMatch(/USD 1\.0 billion|hypothetical/i);
    const portfolio = doc.sections.find((s) => /Demonstration portfolio/i.test(s.heading))!;
    expect(portfolio).toBeTruthy();
    expect(JSON.stringify(portfolio)).toMatch(/synthetic|demonstration/i);
  });

  it('exports a CSV of referenced facts with a header row', () => {
    const lines = doc.csv.content.trim().split('\r\n');
    expect(lines[0]).toContain('factId');
    expect(lines.length).toBeGreaterThan(50);
    expect(doc.csv.content).toContain('BP_2026_Q3');
  });
});

describe('context-specific reports', () => {
  it('uses the linked compare scenarios for scenario comparison', () => {
    const doc = build('scenario-comparison', { scenarioIds: ['s01', 's02', 's03'] });
    const s1 = state.scenarios.find((s) => s.id === 's01')!;
    const s2 = state.scenarios.find((s) => s.id === 's02')!;
    expect(doc.title).toMatch(/Scenario comparison/i);
    const tables = doc.sections.flatMap((s) => s.tables ?? []);
    const kpiTable = tables.find((t) => t.headers.includes('Scenario') && t.headers.includes('Score')) ?? tables[0];
    const names = kpiTable.rows.map((r) => r[1]);
    expect(names.some((n) => n.includes(s1.name) && n.includes(s1.id.toUpperCase()))).toBe(true);
    expect(names.some((n) => n.includes(s2.name) && n.includes(s2.id.toUpperCase()))).toBe(true);
    expect(JSON.stringify(doc.sections)).toMatch(/revers|weight/i);
  });

  it('builds a project brief for a chosen project and falls back to the first project', () => {
    const p = state.projects[3];
    const chosen = build('project-brief', { projectId: p.id });
    expect(chosen.title).toContain(p.name);
    const fallback = build('project-brief');
    expect(fallback.title).toContain(state.projects[0].name);
  });

  it('builds a decision review for a chosen decision and falls back to the first decision', () => {
    const d = state.decisions[1];
    const chosen = build('decision-review', { decisionId: d.id });
    expect(chosen.title).toContain(d.title);
    expect(JSON.stringify(chosen.sections)).toContain(d.businessQuestion.slice(0, 30));
    const fallback = build('decision-review');
    expect(fallback.title).toContain(state.decisions[0].title);
  });

  it('handles an empty workspace without throwing', () => {
    const empty = { ...state, projects: [], scenarios: [], decisions: [], facts: [], sources: [] };
    for (const def of REPORT_TYPES) {
      const doc = buildReportDoc({ type: def.type, preparedBy: 'executive', generatedAt: AT }, empty);
      expect(doc.sections.length).toBeGreaterThan(0);
      expect(doc.limitations.length).toBeGreaterThan(0);
      expect(doc.csv.content.length).toBeGreaterThan(0);
      expect(() => JSON.stringify(doc.json)).not.toThrow();
    }
  });

  it('maps URL parameters to report types and defaults unknown values to the executive brief', () => {
    expect(reportTypeFromParam('decision-review')).toBe('decision-review');
    expect(reportTypeFromParam('nonsense')).toBe('executive-brief');
    expect(reportTypeFromParam(null)).toBe('executive-brief');
  });
});
