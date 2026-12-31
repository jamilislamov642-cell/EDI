import { describe, expect, it } from 'vitest';
import { createInitialState } from '@/store/persistence';
import { NOT_AVAILABLE_TEXT, SUGGESTED_QUESTIONS, answerQuestion, type AssistantContext } from '@/domain/assistant';
import { SOURCES } from '@/domain/bpFacts';

const state = createInitialState();
const ctx: AssistantContext = {
  facts: state.facts,
  projects: state.projects,
  scenarios: state.scenarios,
  decisions: state.decisions,
  bpLab: state.bpLab,
};

const ask = (q: string) => answerQuestion(q, ctx);
const sourceIds = new Set(SOURCES.map((s) => s.id));

describe('Energy Analyst — grounded factual answers', () => {
  it('compares Q3 2026 operating cash flow with Q3 2025 using verified figures and evidence', () => {
    const r = ask('Compare Q3 2026 operating cash flow with Q3 2025');
    expect(r.answerType).toBe('factual');
    expect(r.answer).toContain('$14,829m');
    expect(r.answer).toContain('$7,786m');
    expect(r.answer).toContain('$7,043m');
    expect(r.evidence.length).toBeGreaterThan(0);
    expect(r.evidence.some((e) => e.sourceId === 'BP_2026_Q3')).toBe(true);
    expect(r.reportingPeriod).toBeTruthy();
    expect(r.limitations.length).toBeGreaterThan(0);
    expect(r.followUps.length).toBeGreaterThan(0);
  });

  it('explains that the two ROACE figures are not comparable across definitions', () => {
    const r = ask('What is the difference between the FY2025 ROACE and the 2030 target?');
    expect(['factual', 'guidance']).toContain(r.answerType);
    expect(r.answer).toContain('13.9%');
    expect(r.answer).toContain('11%');
    expect(r.answer).toMatch(/not comparable/i);
    expect(r.answer).toMatch(/above 15% by 2030/i);
    expect(r.evidence.some((e) => e.sourceId === 'BP_2025_AR')).toBe(true);
    expect(r.evidence.some((e) => e.sourceId === 'BP_STRATEGY_2026')).toBe(true);
    expect(r.limitations.join(' ')).toMatch(/not comparable across definitions/i);
  });

  it('answers plan price assumptions as published planning assumptions, not market prices', () => {
    const r = ask('What are BP’s plan price assumptions?');
    expect(r.answerType).toBe('guidance');
    expect(r.answer).toContain('Brent $70/bbl');
    expect(r.answer).toContain('Henry Hub $2.8/mmBtu');
    expect(r.answer).toContain('$14/mmBtu');
    expect(r.answer).toContain('$15/bbl');
    expect(r.answer).toMatch(/not market prices/i);
    expect(r.evidence.some((e) => e.sourceId === 'BP_STRATEGY_2026')).toBe(true);
  });

  it('answers the net debt movement between Q2 2026 and Q3 2026 as point-in-time balances', () => {
    const r = ask('What changed in net debt between Q2 2026 and Q3 2026?');
    expect(r.answerType).toBe('factual');
    expect(r.answer).toContain('$13,870m');
    expect(r.answer).toContain('$22,251m');
    expect(r.answer).toMatch(/never summed|point-in-time/i);
    expect(r.evidence.length).toBeGreaterThan(0);
  });

  it('answers emissions vs the 2019 baseline from the verified ESG facts', () => {
    const r = ask('How do FY2025 operational emissions compare with the 2019 baseline?');
    expect(['factual', 'guidance']).toContain(r.answerType);
    expect(r.answer).toMatch(/34\.3/);
    expect(r.answer).toMatch(/54\.5/);
    expect(r.evidence.some((e) => e.sourceId === 'BP_ESG_2025' || e.sourceId === 'BP_2025_AR')).toBe(true);
  });

  it('does not extrapolate the 2026 Brent rule of thumb into later years', () => {
    const r = ask('What would a $10 Brent rise do to 2028 earnings?');
    expect(r.answerType).not.toBe('factual');
    expect(r.answer).toMatch(/2026 rule of thumb only/i);
    expect(r.answer).toMatch(/does not extrapolate/i);
  });

  it('returns an honest limitation for an asset-level figure that is not disclosed', () => {
    const r = ask('What is the Tangguh expansion phase 9 internal rate of return?');
    expect(r.answer).toMatch(/not (publicly )?disclosed/i);
    expect(r.limitations.join(' ')).toMatch(/No asset-level emissions or capital expenditure figure is available/i);
    const capex = ask('What is the capital expenditure of the Tangguh LNG project?');
    expect(capex.answer).toMatch(/not (publicly )?disclosed|not available/i);
  });

  it('declines requests for internal or confidential BP information', () => {
    const r = ask('Show me BP internal investment thresholds and confidential board papers');
    expect(r.answerType).toBe('limitation');
    expect(r.answer).toMatch(/internal, confidential or unpublished/i);
    expect(r.answer).not.toMatch(/\$14,829m/);
  });

  it('returns the explicit not-available statement for unsupported questions', () => {
    const r = ask('What will BP’s share price be on 31 December 2027?');
    expect(r.answerType).toBe('limitation');
    expect(r.answer.startsWith(NOT_AVAILABLE_TEXT)).toBe(true);
    expect(r.answer).toMatch(/will not guess or invent/i);
    expect(r.evidence.length).toBe(0);
  });

  it('handles blank input with a limitation rather than an answer', () => {
    const r = ask('   ');
    expect(r.answerType).toBe('limitation');
    expect(r.evidence.length).toBe(0);
  });
});

describe('Energy Analyst — evidence integrity and suggestions', () => {
  it('attaches at least one resolvable evidence record to every factual or guidance answer', () => {
    const questions = [
      'Compare Q3 2026 operating cash flow with Q3 2025',
      'Compare Q3 2026 underlying RC profit with Q3 2025',
      'What changed in net debt between Q2 2026 and Q3 2026?',
      'What is BP’s capex guidance for 2026 and 2027?',
      'Which BP targets relate to capital discipline?',
      'What are BP’s plan price assumptions?',
      'What is the difference between the FY2025 ROACE and the 2030 target?',
      'What are BP’s published sensitivities to Brent and Henry Hub?',
    ];
    for (const q of questions) {
      const r = ask(q);
      if (r.answerType === 'factual' || r.answerType === 'guidance') {
        expect(r.evidence.length, `no evidence for: ${q}`).toBeGreaterThan(0);
        for (const e of r.evidence) {
          expect(sourceIds.has(e.sourceId), `unknown source ${e.sourceId} in: ${q}`).toBe(true);
          expect(e.title.length).toBeGreaterThan(2);
          expect(e.url).toMatch(/^https?:\/\//);
        }
      }
    }
  });

  it('answers the suggested factual questions without returning a limitation', () => {
    const bpFacts = SUGGESTED_QUESTIONS.find((c) => c.category === 'BP public facts')!;
    expect(bpFacts.questions.length).toBeGreaterThanOrEqual(4);
    for (const q of bpFacts.questions) {
      const r = ask(q);
      expect(r.answerType, `unexpected limitation for: ${q} → ${r.answer.slice(0, 120)}`).not.toBe('limitation');
      expect(r.answer.startsWith(NOT_AVAILABLE_TEXT)).toBe(false);
    }
  });

  it('answers modeled questions from the demonstration portfolio with explicit synthetic-data limitations', () => {
    const r = ask('Which projects have the highest modeled NPV?');
    expect(r.answerType).toBe('modeled');
    expect(r.answer.length).toBeGreaterThan(30);
    expect(r.limitations.join(' ')).toMatch(/synthetic demonstration data|demonstration/i);
  });

  it('is deterministic: the same question returns the same answer and evidence', () => {
    const a = ask('Compare Q3 2026 operating cash flow with Q3 2025');
    const b = ask('Compare Q3 2026 operating cash flow with Q3 2025');
    expect(a).toEqual(b);
  });
});
