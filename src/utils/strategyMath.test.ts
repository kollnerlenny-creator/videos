import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePlanStats,
  calculateViralProjection,
  extractCitationsFromSteps,
  filterNiches,
  safeParseJson,
  validateAuditInput,
  validateStudioInput,
} from './strategyMath';
import type { NicheFormat, VideoPlanItem } from '../types/strategy';

const mockNiches: NicheFormat[] = [
  {
    id: 'n1',
    title: 'Glass Fruit ASMR',
    category: 'Sensory Loop',
    region: 'Global',
    durationCategory: '15-30s Loop',
    targetSeconds: 18,
    difficulty: 'Niedrig',
    rpmEstimateEur: '0,00 € (Short-Loop)',
    rpmMidEur: 0,
    completionTargetPct: 92,
    rewatchPotentialPct: 35,
    creatorRewardsEligible: 'Eingeschränkt',
    hookExample: 'Gläserne Erdbeere schneiden',
    whyItWorks: 'Hohe Rewatch-Rate durch Sound',
    dachTip: 'Funktioniert sprachfrei',
    recommendedStack: ['Veo'],
    visualPromptBlueprint: 'glass strawberry',
    motionPromptBlueprint: 'slow slice',
    riskWarning: 'Kein Creator Rewards unter 60s',
  },
  {
    id: 'n2',
    title: 'Psychologie & Dark Facts',
    category: 'Edutainment',
    region: 'DACH',
    durationCategory: '60-90s Rewards',
    targetSeconds: 68,
    difficulty: 'Mittel',
    rpmEstimateEur: '0,45–0,85 €',
    rpmMidEur: 0.65,
    completionTargetPct: 72,
    rewatchPotentialPct: 16,
    creatorRewardsEligible: 'Nur mit menschlichem Schnitt',
    hookExample: '3 Sätze von Manipulatoren',
    whyItWorks: 'Starke Kommentar-Diskussionen',
    dachTip: 'Analytischer Tonfall',
    recommendedStack: ['Gemini', 'ElevenLabs', 'CapCut'],
    visualPromptBlueprint: 'minimal shadows',
    motionPromptBlueprint: 'slow dolly',
    riskWarning: 'KI-Label prüfen',
  },
  {
    id: 'n3',
    title: 'History Vlogs',
    category: 'Edutainment',
    region: 'Beide',
    durationCategory: '60-90s Rewards',
    targetSeconds: 64,
    difficulty: 'Hoch',
    rpmEstimateEur: '0,55–1,10 €',
    rpmMidEur: 0.8,
    completionTargetPct: 74,
    rewatchPotentialPct: 18,
    creatorRewardsEligible: 'Gut geeignet',
    hookExample: 'POV Rom 44 v. Chr.',
    whyItWorks: 'Visueller Kontrast',
    dachTip: 'Europäische Geschichte nutzen',
    recommendedStack: ['Veo', 'Kling', 'CapCut'],
    visualPromptBlueprint: 'roman forum',
    motionPromptBlueprint: 'handheld vlog',
    riskWarning: 'Hohe Produktionszeit',
  },
];

test('filterNiches respects region, duration, and search query', () => {
  assert.equal(filterNiches(mockNiches, 'Alle', 'Alle', '').length, 3);
  assert.equal(filterNiches(mockNiches, 'DACH', 'Alle', '').length, 2); // DACH + Beide
  assert.equal(filterNiches(mockNiches, 'Global', '15-30s Loop', '').length, 1);
  assert.equal(filterNiches(mockNiches, 'Alle', 'Alle', 'manipulat').length, 1);
  assert.equal(filterNiches(mockNiches, 'DACH', '15-30s Loop', '').length, 0);
});

test('calculateViralProjection enforces 60s Creator Rewards minimum', () => {
  const shortLoop = calculateViralProjection({
    monthlyViews: 500000,
    videoDurationSec: 20,
    completionRatePct: 90,
    rewatchRatePct: 25,
    rpmEur: 0.8,
    qualifiedViewRatioPct: 50,
  });
  assert.equal(shortLoop.creatorRewardsEligible, false);
  assert.equal(shortLoop.qualifiedViews, 0);
  assert.equal(shortLoop.estimatedRevenueEur, 0);
  assert.equal(shortLoop.viralTier, 'Viral-Durchbruch');
  assert.equal(shortLoop.avgWatchTimeSec, 23);

  const longRewards = calculateViralProjection({
    monthlyViews: 500000,
    videoDurationSec: 68,
    completionRatePct: 62,
    rewatchRatePct: 10,
    rpmEur: 0.6,
    qualifiedViewRatioPct: 45,
  });
  assert.equal(longRewards.creatorRewardsEligible, true);
  assert.equal(longRewards.qualifiedViews, 225000);
  assert.equal(longRewards.estimatedRevenueEur, 135);
  assert.equal(longRewards.viralTier, 'Starkes Wachstum');
});

test('calculatePlanStats aggregates views, retention, and AI label ratio', () => {
  const items: VideoPlanItem[] = [
    {
      day: 1,
      phase: 'Phase 1: Test (Tag 1–10)',
      format: 'History Vlog',
      topic: 'Rom',
      hook: 'POV',
      targetDurationSec: 65,
      status: 'Gepostet',
      views: 12000,
      retention3sPct: 68,
      completionPct: 52,
      aiLabelSet: true,
      notes: '',
    },
    {
      day: 2,
      phase: 'Phase 1: Test (Tag 1–10)',
      format: 'Glass ASMR',
      topic: 'Erdbeere',
      hook: 'Sound',
      targetDurationSec: 18,
      status: 'Gepostet',
      views: 48000,
      retention3sPct: 76,
      completionPct: 84,
      aiLabelSet: false,
      notes: '',
    },
    {
      day: 3,
      phase: 'Phase 1: Test (Tag 1–10)',
      format: 'Psychologie',
      topic: 'Tricks',
      hook: 'Stop',
      targetDurationSec: 66,
      status: 'Skript fertig',
      views: null,
      retention3sPct: null,
      completionPct: null,
      aiLabelSet: true,
      notes: '',
    },
  ];
  const stats = calculatePlanStats(items);
  assert.equal(stats.total, 3);
  assert.equal(stats.posted, 2);
  assert.equal(stats.readyOrProduced, 3);
  assert.equal(stats.completionPct, 67);
  assert.equal(stats.labeledRatioPct, 50);
  assert.equal(stats.totalViews, 60000);
  assert.equal(stats.avgRetention3s, 72);
  assert.equal(stats.avgCompletion, 68);
});

test('validation helpers catch invalid inputs cleanly', () => {
  assert.ok(validateStudioInput('hi', 60));
  assert.ok(validateStudioInput('Gutes Thema', 5));
  assert.ok(validateStudioInput('Gutes Thema', 300));
  assert.equal(validateStudioInput('POV: Ein Tag im alten Rom', 65), null);
  assert.ok(validateAuditInput('ok', 'Langes Skript zum Testen'));
  assert.ok(validateAuditInput('Guter Hook hier', 'kurz'));
  assert.equal(validateAuditInput('Guter Hook hier', 'Das ist ein vollständiger Skript-Ausschnitt.'), null);
});

test('extractCitationsFromSteps deduplicates url_citation entries', () => {
  const steps = [
    {
      type: 'model_output',
      content: [
        {
          type: 'text',
          text: 'Test',
          annotations: [
            { type: 'url_citation', url: 'https://example.com/a', title: 'Quelle A' },
            { type: 'url_citation', url: 'https://example.com/a', title: 'Duplikat' },
            { type: 'url_citation', url: 'https://www.tiktok.com/rules' },
          ],
        },
      ],
    },
  ];
  const result = extractCitationsFromSteps(steps);
  assert.equal(result.length, 2);
  assert.equal(result[0].title, 'Quelle A');
  assert.equal(result[1].title, 'tiktok.com');
});

test('safeParseJson parses fenced and raw JSON objects', () => {
  assert.deepEqual(safeParseJson<{ a: number }>('```json\n{"a": 42}\n```'), { a: 42 });
  assert.deepEqual(safeParseJson<{ b: string }>('Prefix {"b": "ok"} suffix'), { b: 'ok' });
  assert.equal(safeParseJson('invalid'), null);
});
