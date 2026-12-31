import { describe, expect, it } from 'vitest';
import { createInitialState } from '@/store/persistence';
import { detectInsights } from '@/domain/insights';
import { sourceById } from '@/domain/bpFacts';

const state = createInitialState();
const insights = detectInsights(state.facts, state.projects, state.scenarios, state.decisions, state.sources);

describe('detectInsights', () => {
  it('detects the year-on-year operating cash flow movement with traceable supporting values', () => {
    const ocf = insights.find((i) => i.id === 'ins-ocf-yoy');
    expect(ocf).toBeDefined();
    expect(ocf!.category).toBe('Financial change');
    expect(ocf!.title).toMatch(/Operating cash flow up \$7\.04bn year on year in Q3 2026/);
    expect(ocf!.supportingValues.join(' | ')).toMatch(/14\.83bn/);
    expect(ocf!.supportingValues.join(' | ')).toMatch(/7\.79bn/);
    expect(ocf!.supportingValues.join(' | ')).toMatch(/\+90\.5%|\+90\.4%/);
    expect(ocf!.sourceId).toBe('BP_2026_Q3');
    expect(ocf!.sourceUrl).toMatch(/^https?:\/\//);
    expect(ocf!.period).toBe('Q3 2026 vs Q3 2025');
    expect(ocf!.trigger.length).toBeGreaterThan(20);
    expect(ocf!.confidenceExplanation.length).toBeGreaterThan(20);
    expect(ocf!.confidence).toBe('High');
  });

  it('never attributes a cause the snapshot does not support', () => {
    const ocf = insights.find((i) => i.id === 'ins-ocf-yoy')!;
    expect(ocf.attribution).toMatch(/^None\./);
    expect(ocf.attribution).toMatch(/does not attribute a cause/i);
    expect(ocf.interpretation).toMatch(/calculated by EDI/i);
  });

  it('produces a meaningful set of insights across financial, emissions, guidance and model categories', () => {
    expect(insights.length).toBeGreaterThanOrEqual(6);
    expect(new Set(insights.map((i) => i.id)).size).toBe(insights.length);
    expect(insights.some((i) => /emissions/i.test(i.category))).toBe(true);
    expect(insights.some((i) => /guidance|capital/i.test(i.category))).toBe(true);
    expect(insights.some((i) => /ins-urc-q3/.test(i.id))).toBe(true);
    expect(insights.some((i) => /ins-net-debt/.test(i.id))).toBe(true);
  });

  it('gives every insight a triggering rule, evidence, confidence and resolvable source', () => {
    for (const i of insights) {
      expect(i.rule.length).toBeGreaterThan(5);
      expect(i.title.length).toBeGreaterThan(10);
      expect(i.trigger.length).toBeGreaterThan(15);
      expect(i.interpretation.length).toBeGreaterThan(20);
      expect(i.attribution.length).toBeGreaterThan(10);
      expect(i.confidenceExplanation.length).toBeGreaterThan(10);
      expect(['High', 'Medium', 'Low']).toContain(i.confidence);
      expect(i.supportingValues.length).toBeGreaterThan(0);
      expect(i.sourceId.length).toBeGreaterThan(0);
      if (sourceById(i.sourceId)) expect(i.sourceUrl).toBe(sourceById(i.sourceId)!.url);
      expect(i.sourceTitle.length).toBeGreaterThan(2);
    }
  });

  it('is deterministic and handles an empty fact set without throwing', () => {
    const again = detectInsights(state.facts, state.projects, state.scenarios, state.decisions, state.sources);
    expect(again).toEqual(insights);
    const none = detectInsights([], state.projects, state.scenarios, state.decisions, state.sources);
    expect(Array.isArray(none)).toBe(true);
    for (const i of none) expect(i.id).not.toBe('ins-ocf-yoy');
  });
});
