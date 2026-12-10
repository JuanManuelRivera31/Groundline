import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sampleJson, SAMPLE_OUT } from '../build-sample-dashboard.ts';
import { dailyStats, fnv1a, percentileCont, SAMPLE_BANNER, stableUuid, titleFromUrl, type SampleConversation } from '../lib/sample-dashboard.ts';

const root = join(import.meta.dirname, '..', '..');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('sample dashboard data', () => {
  const json = sampleJson();
  const data = JSON.parse(json) as {
    banner: string;
    conversations: { id: string; question: string; status: string; created_at: string }[];
    handoffs: { conversation_id: string; bot_status: string }[];
    gaps: Record<string, { groups: unknown[] }>;
    daily: { days: { day: string }[]; api_usage: unknown[] };
  };

  it('is up to date: pnpm sample:build reproduces the committed file', () => {
    expect(readFileSync(join(root, SAMPLE_OUT), 'utf8').replace(/\r\n/g, '\n')).toBe(json);
  });

  it('carries the exact banner and only synthetic dev questions', () => {
    expect(data.banner).toBe(SAMPLE_BANNER);
    expect(SAMPLE_BANNER).toBe('Sample data from the evaluation runs — synthetic questions, simulated dates, no visitor data.');
    const dev = new Set(
      readFileSync(join(root, 'evals/plausible/dev.jsonl'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => (JSON.parse(l) as { question: string }).question),
    );
    expect(data.conversations).toHaveLength(101);
    for (const c of data.conversations) expect(dev.has(c.question)).toBe(true);
  });

  it('uses API-shaped ids and links every case to a conversation', () => {
    const ids = new Set(data.conversations.map((c) => c.id));
    expect(ids.size).toBe(data.conversations.length);
    for (const id of ids) expect(id).toMatch(UUID);
    for (const h of data.handoffs) {
      expect(ids.has(h.conversation_id)).toBe(true);
      expect(['handoff', 'insufficient']).toContain(h.bot_status);
    }
  });

  it('spreads the conversations over 14 simulated days, newest first', () => {
    expect(data.daily.days).toHaveLength(14);
    const times = data.conversations.map((c) => Date.parse(c.created_at));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect(Object.keys(data.gaps)).toEqual(['7', '14', '30']);
  });
});

describe('helpers', () => {
  it('percentileCont interpolates like PostgreSQL', () => {
    expect(percentileCont([], 0.5)).toBeNull();
    expect(percentileCont([10], 0.95)).toBe(10);
    expect(percentileCont([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(percentileCont([0, 100], 0.95)).toBeCloseTo(95, 10);
  });

  it('stableUuid is deterministic and UUID-shaped', () => {
    expect(stableUuid('a')).toBe(stableUuid('a'));
    expect(stableUuid('a')).not.toBe(stableUuid('b'));
    expect(stableUuid('v4/dev-001')).toMatch(UUID);
    expect(fnv1a('x')).not.toBe(fnv1a('y'));
  });

  it('titleFromUrl names a page from its slug', () => {
    expect(titleFromUrl('https://plausible.io/docs/custom-locations#x')).toBe('Custom locations');
  });

  it('counts model-eligible conversations like the SQL (no floor hits, region blocks or articles-only)', () => {
    const base = {
      id: 'x',
      createdAt: new Date('2026-11-20T10:00:00Z'),
      questionRedacted: 'q',
      lang: 'en' as const,
      answer: '',
      sources: [],
      articles: [],
      handoffOffered: false,
      answeredBy: null,
      hedged: false,
      nearestUrl: null,
      nearestTitle: null,
      maxSimilarity: null,
      generationRequests: 0,
      promptTokens: 1,
      outputTokens: 1,
      thoughtsTokens: 0,
      costUsd: 0.001,
      country: null,
      error: null,
      cached: false,
    };
    const rows: SampleConversation[] = [
      { record: { ...base, status: 'answered', floorHit: false, latencyMs: 100 }, usage: [] },
      { record: { ...base, status: 'insufficient', floorHit: true, latencyMs: 50 }, usage: [] },
      { record: { ...base, status: 'unavailable', floorHit: false, latencyMs: 7500 }, usage: [] },
      { record: { ...base, status: 'articles_only', floorHit: false, latencyMs: 30 }, usage: [] },
    ];
    const [day] = dailyStats(rows).conversations;
    expect(day).toMatchObject({ total: 4, modelEligible: 2, unavailable: 1, latencyP50Ms: 75 });
  });
});
