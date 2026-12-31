export type AppTab = 'januar' | 'strategie' | 'nischen' | 'studio' | 'trends' | 'plan';

export type MarketRegion = 'DACH' | 'Global' | 'Beide';
export type DurationCategory = '15-30s Loop' | '35-55s Story' | '60-90s Rewards';
export type DifficultyLevel = 'Niedrig' | 'Mittel' | 'Hoch';

export interface ResearchCitation {
  id: number;
  label: string;
  source: string;
  url: string;
  summary: string;
}

export interface StrategySectionItem {
  heading: string;
  body: string;
  bullets?: string[];
  dataTable?: {
    columns: string[];
    rows: string[][];
  };
  pullQuote?: {
    text: string;
    attribution: string;
  };
}

export interface StrategyChapter {
  id: string;
  index: string;
  shortTitle: string;
  title: string;
  subtitle: string;
  readTime: string;
  lead: string;
  sections: StrategySectionItem[];
  marginNotes: Array<{
    label: string;
    value: string;
    note: string;
  }>;
  citationIds: number[];
}

export interface NicheFormat {
  id: string;
  title: string;
  category: string;
  region: MarketRegion;
  durationCategory: DurationCategory;
  targetSeconds: number;
  difficulty: DifficultyLevel;
  rpmEstimateEur: string;
  rpmMidEur: number;
  completionTargetPct: number;
  rewatchPotentialPct: number;
  creatorRewardsEligible: 'Gut geeignet' | 'Nur mit menschlichem Schnitt' | 'Eingeschränkt';
  hookExample: string;
  whyItWorks: string;
  dachTip: string;
  recommendedStack: string[];
  visualPromptBlueprint: string;
  motionPromptBlueprint: string;
  riskWarning: string;
  imagePath?: string;
  imageCaption?: string;
}

export interface StudioRequest {
  nicheId: string;
  nicheTitle: string;
  topic: string;
  market: 'DACH (Deutsch)' | 'Global (Englisch)';
  durationSeconds: number;
  styleTone: string;
  includeLoop: boolean;
}

export interface StudioScene {
  timeRange: string;
  beatLabel: string;
  voiceoverLine: string;
  onScreenText: string;
  visualPrompt: string;
  motionPrompt: string;
  sfxAndCut: string;
}

export interface StudioProductionPack {
  id: string;
  createdAt: string;
  title: string;
  nicheTitle: string;
  market: string;
  durationSeconds: number;
  strategicAngle: string;
  hooks: Array<{
    type: string;
    spoken: string;
    visualAction: string;
    onScreenText: string;
  }>;
  fullVoiceoverScript: string;
  voiceDirection: string;
  scenes: StudioScene[];
  loopTransitionTip: string;
  caption: string;
  seoKeywords: string[];
  hashtags: string[];
  complianceChecklist: string[];
  bestPostingNotes: string;
}

export interface HookAuditRequest {
  hookText: string;
  scriptText: string;
  nicheTitle: string;
  durationSeconds: number;
}

export interface HookAuditResult {
  verdict: string;
  retentionRiskLevel: 'Niedrig' | 'Mittel' | 'Hoch';
  aiSlopWarnings: string[];
  strengths: string[];
  improvements: string[];
  rewrittenHooks: Array<{
    angle: string;
    text: string;
    reason: string;
  }>;
  pacingAdvice: string;
}

export interface TrendSearchResult {
  query: string;
  summary: string;
  keyTrends: Array<{
    title: string;
    whyViral: string;
    executionIdea: string;
  }>;
  sources: Array<{
    title: string;
    url: string;
  }>;
  searchedAt: string;
}

export type PlanStatus = 'Offen' | 'Skript fertig' | 'Produziert' | 'Gepostet';

export interface VideoPlanItem {
  day: number;
  phase: 'Phase 1: Test (Tag 1–10)' | 'Phase 2: Iteration (Tag 11–20)' | 'Phase 3: Skalierung (Tag 21–30)';
  format: string;
  topic: string;
  hook: string;
  targetDurationSec: number;
  status: PlanStatus;
  views: number | null;
  retention3sPct: number | null;
  completionPct: number | null;
  aiLabelSet: boolean;
  notes: string;
}

export interface ViralProjectionInput {
  monthlyViews: number;
  videoDurationSec: number;
  completionRatePct: number;
  rewatchRatePct: number;
  rpmEur: number;
  qualifiedViewRatioPct: number;
}

export interface ViralProjectionResult {
  creatorRewardsEligible: boolean;
  qualifiedViews: number;
  estimatedRevenueEur: number;
  avgWatchTimeSec: number;
  viralTier: '200-View-Testbatch' | 'Nischen-Basis' | 'Starkes Wachstum' | 'Viral-Durchbruch';
  recommendation: string;
}
