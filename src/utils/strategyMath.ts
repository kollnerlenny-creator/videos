import type {
  DurationCategory,
  MarketRegion,
  NicheFormat,
  StudioProductionPack,
  VideoPlanItem,
  ViralProjectionInput,
  ViralProjectionResult,
} from '../types/strategy';

export function filterNiches(
  niches: NicheFormat[],
  regionFilter: 'Alle' | MarketRegion,
  durationFilter: 'Alle' | DurationCategory,
  searchQuery: string
): NicheFormat[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();
  return niches.filter((niche) => {
    const matchesRegion =
      regionFilter === 'Alle' ||
      niche.region === regionFilter ||
      niche.region === 'Beide';
    const matchesDuration =
      durationFilter === 'Alle' || niche.durationCategory === durationFilter;
    const matchesQuery =
      normalizedQuery.length === 0 ||
      niche.title.toLowerCase().includes(normalizedQuery) ||
      niche.category.toLowerCase().includes(normalizedQuery) ||
      niche.whyItWorks.toLowerCase().includes(normalizedQuery) ||
      niche.hookExample.toLowerCase().includes(normalizedQuery);
    return matchesRegion && matchesDuration && matchesQuery;
  });
}

export function calculateViralProjection(
  input: ViralProjectionInput
): ViralProjectionResult {
  const safeViews = Math.max(0, Math.round(input.monthlyViews));
  const safeDuration = Math.max(5, Math.min(600, input.videoDurationSec));
  const safeCompletion = Math.max(0, Math.min(100, input.completionRatePct));
  const safeRewatch = Math.max(0, Math.min(100, input.rewatchRatePct));
  const safeRpm = Math.max(0, input.rpmEur);
  const safeQualifiedRatio = Math.max(0, Math.min(100, input.qualifiedViewRatioPct));

  const creatorRewardsEligible = safeDuration >= 60;
  const qualifiedViews = creatorRewardsEligible
    ? Math.round(safeViews * (safeQualifiedRatio / 100))
    : 0;
  const estimatedRevenueEur = creatorRewardsEligible
    ? Number(((qualifiedViews / 1000) * safeRpm).toFixed(2))
    : 0;

  const effectiveWatchMultiplier = safeCompletion / 100 + safeRewatch / 100;
  const avgWatchTimeSec = Number((safeDuration * effectiveWatchMultiplier).toFixed(1));

  let viralTier: ViralProjectionResult['viralTier'];
  let recommendation: string;

  if (safeCompletion >= 70 && safeRewatch >= 15) {
    viralTier = 'Viral-Durchbruch';
    recommendation = creatorRewardsEligible
      ? 'Hervorragende Completion- und Rewatch-Signale bei >60s Länge. Skaliere dieses Format mit 3–5 Varianten pro Woche.'
      : 'Sehr starkes Loop-Signal für maximale Reichweite und Follower-Aufbau. Teste zusätzlich eine 62–75s-Version für Creator Rewards.';
  } else if (safeCompletion >= 55) {
    viralTier = 'Starkes Wachstum';
    recommendation =
      'Gute Basis-Retention. Kürze tote Sekunden im Mittelteil und setze alle 2–3 Sekunden visuelle Pattern-Interrupts, um über 70% zu kommen.';
  } else if (safeCompletion >= 35) {
    viralTier = 'Nischen-Basis';
    recommendation =
      'Die ersten 3 Sekunden halten einen Teil der Zuschauer, aber die Kurve fällt zu früh ab. Überarbeite den Hook und entferne langsame KI-Szenen.';
  } else {
    viralTier = '200-View-Testbatch';
    recommendation =
      'Typische Retention-Hürde im ersten Test-Batch (150–300 Views). Starte direkt mitten im Geschehen mit klarem Text-Hook in Frame 1.';
  }

  return {
    creatorRewardsEligible,
    qualifiedViews,
    estimatedRevenueEur,
    avgWatchTimeSec,
    viralTier,
    recommendation,
  };
}

export interface PlanStats {
  total: number;
  posted: number;
  readyOrProduced: number;
  completionPct: number;
  labeledRatioPct: number;
  totalViews: number;
  avgRetention3s: number;
  avgCompletion: number;
}

export function calculatePlanStats(items: VideoPlanItem[]): PlanStats {
  const total = items.length;
  const postedItems = items.filter((i) => i.status === 'Gepostet');
  const posted = postedItems.length;
  const readyOrProduced = items.filter(
    (i) => i.status === 'Skript fertig' || i.status === 'Produziert' || i.status === 'Gepostet'
  ).length;
  const completionPct = total === 0 ? 0 : Math.round((posted / total) * 100);
  const labeledPosted = postedItems.filter((i) => i.aiLabelSet).length;
  const labeledRatioPct =
    posted === 0 ? 100 : Math.round((labeledPosted / posted) * 100);

  const totalViews = postedItems.reduce((sum, item) => sum + (item.views ?? 0), 0);

  const withRet3 = postedItems.filter((i) => i.retention3sPct !== null);
  const avgRetention3s =
    withRet3.length === 0
      ? 0
      : Number(
          (
            withRet3.reduce((s, i) => s + (i.retention3sPct ?? 0), 0) / withRet3.length
          ).toFixed(1)
        );

  const withComp = postedItems.filter((i) => i.completionPct !== null);
  const avgCompletion =
    withComp.length === 0
      ? 0
      : Number(
          (
            withComp.reduce((s, i) => s + (i.completionPct ?? 0), 0) / withComp.length
          ).toFixed(1)
        );

  return {
    total,
    posted,
    readyOrProduced,
    completionPct,
    labeledRatioPct,
    totalViews,
    avgRetention3s,
    avgCompletion,
  };
}

export function validateStudioInput(topic: string, durationSeconds: number): string | null {
  const clean = topic.trim();
  if (clean.length < 4) {
    return 'Bitte gib ein konkretes Thema oder eine Videoidee ein (mindestens 4 Zeichen).';
  }
  if (clean.length > 260) {
    return 'Bitte halte das Thema unter 260 Zeichen für präzise Skripte.';
  }
  if (!Number.isFinite(durationSeconds) || durationSeconds < 12 || durationSeconds > 180) {
    return 'Die Videolänge muss zwischen 12 und 180 Sekunden liegen.';
  }
  return null;
}

export function validateAuditInput(hookText: string, scriptText: string): string | null {
  if (hookText.trim().length < 5) {
    return 'Bitte gib deinen Hook (erste 3 Sekunden) mit mindestens 5 Zeichen ein.';
  }
  if (scriptText.trim().length < 15) {
    return 'Bitte füge mindestens einen kurzen Skript-Ausschnitt (15+ Zeichen) hinzu.';
  }
  return null;
}

export function extractCitationsFromSteps(
  steps: unknown
): Array<{ title: string; url: string }> {
  if (!Array.isArray(steps)) return [];
  const seen = new Set<string>();
  const sources: Array<{ title: string; url: string }> = [];

  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const typedStep = step as { type?: string; content?: unknown };
    if (typedStep.type !== 'model_output' || !Array.isArray(typedStep.content)) {
      continue;
    }
    for (const block of typedStep.content) {
      if (!block || typeof block !== 'object') continue;
      const typedBlock = block as { type?: string; annotations?: unknown };
      if (typedBlock.type !== 'text' || !Array.isArray(typedBlock.annotations)) {
        continue;
      }
      for (const ann of typedBlock.annotations) {
        if (!ann || typeof ann !== 'object') continue;
        const typedAnn = ann as { type?: string; url?: string; title?: string };
        if (typedAnn.type === 'url_citation' && typedAnn.url && !seen.has(typedAnn.url)) {
          seen.add(typedAnn.url);
          sources.push({
            url: typedAnn.url,
            title: typedAnn.title?.trim() || getDomainLabel(typedAnn.url),
          });
        }
      }
    }
  }
  return sources;
}

export function getDomainLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function safeParseJson<T>(rawText: string | undefined): T | null {
  if (!rawText) return null;
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```json\s*([\s\S]*?)\s*```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    const objMatch = candidate.match(/(\{[\s\S]*\})/);
    if (!objMatch) return null;
    try {
      return JSON.parse(objMatch[1]) as T;
    } catch {
      return null;
    }
  }
}

export function formatStudioPackAsText(pack: StudioProductionPack): string {
  const lines: string[] = [
    `# ${pack.title}`,
    `Nische: ${pack.nicheTitle} | Markt: ${pack.market} | Länge: ${pack.durationSeconds}s`,
    '',
    '## Hook-Varianten (0–3s)',
    ...pack.hooks.map(
      (h, idx) =>
        `${idx + 1}. [${h.type}] "${h.spoken}" | Text: ${h.onScreenText} | Bild: ${h.visualAction}`
    ),
    '',
    '## Voiceover-Skript',
    pack.fullVoiceoverScript,
    `Regie: ${pack.voiceDirection}`,
    '',
    '## Szenen & KI-Prompts',
    ...pack.scenes.flatMap((s, i) => [
      `### Szene ${i + 1} (${s.timeRange} · ${s.beatLabel})`,
      `Voiceover: ${s.voiceoverLine}`,
      `Text-Overlay: ${s.onScreenText}`,
      `Bild-Prompt: ${s.visualPrompt}`,
      `Video-Motion-Prompt: ${s.motionPrompt}`,
      `Schnitt/SFX: ${s.sfxAndCut}`,
      '',
    ]),
    `## Loop-Übergang: ${pack.loopTransitionTip}`,
    '',
    `## Caption`,
    pack.caption,
    `Keywords: ${pack.seoKeywords.join(', ')}`,
    `Hashtags: ${pack.hashtags.join(' ')}`,
  ];
  return lines.join('\n');
}

export function formatEur(amount: number): string {
  return new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: amount >= 100 ? 0 : 2,
  }).format(amount);
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat('de-DE').format(Math.round(value));
}
