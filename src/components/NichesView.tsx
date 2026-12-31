import { useMemo, useState } from 'react';
import { Check, Copy, Search, ArrowRight } from 'lucide-react';
import { NICHE_FORMATS } from '../data/strategyData';
import type { DurationCategory, MarketRegion, NicheFormat } from '../types/strategy';
import {
  calculateViralProjection,
  filterNiches,
  formatEur,
  formatNumber,
} from '../utils/strategyMath';
import { SafeImage } from './SafeImage';

interface NichesViewProps {
  onOpenInStudio: (niche: NicheFormat) => void;
}

const REGION_OPTIONS: Array<'Alle' | MarketRegion> = ['Alle', 'DACH', 'Global'];
const DURATION_OPTIONS: Array<'Alle' | DurationCategory> = [
  'Alle',
  '15-30s Loop',
  '35-55s Story',
  '60-90s Rewards',
];

export function NichesView({ onOpenInStudio }: NichesViewProps) {
  const [regionFilter, setRegionFilter] = useState<'Alle' | MarketRegion>('Alle');
  const [durationFilter, setDurationFilter] = useState<'Alle' | DurationCategory>('Alle');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>(NICHE_FORMATS[0].id);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Rechner state
  const [monthlyViews, setMonthlyViews] = useState<number>(250000);
  const [videoDurationSec, setVideoDurationSec] = useState<number>(66);
  const [completionRatePct, setCompletionRatePct] = useState<number>(68);
  const [rewatchRatePct, setRewatchRatePct] = useState<number>(15);
  const [rpmEur, setRpmEur] = useState<number>(0.65);
  const [qualifiedViewRatioPct, setQualifiedViewRatioPct] = useState<number>(48);

  const filteredNiches = useMemo(
    () => filterNiches(NICHE_FORMATS, regionFilter, durationFilter, searchQuery),
    [regionFilter, durationFilter, searchQuery]
  );

  const featuredNiches = filteredNiches.filter((n) => Boolean(n.imagePath));
  const selectedNiche =
    NICHE_FORMATS.find((n) => n.id === selectedId) ?? NICHE_FORMATS[0];

  const projection = useMemo(
    () =>
      calculateViralProjection({
        monthlyViews,
        videoDurationSec,
        completionRatePct,
        rewatchRatePct,
        rpmEur,
        qualifiedViewRatioPct,
      }),
    [
      monthlyViews,
      videoDurationSec,
      completionRatePct,
      rewatchRatePct,
      rpmEur,
      qualifiedViewRatioPct,
    ]
  );

  const copyPrompt = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setCopiedKey(null);
    }
  };

  const applyNicheToCalculator = (niche: NicheFormat) => {
    setSelectedId(niche.id);
    setVideoDurationSec(niche.targetSeconds);
    setCompletionRatePct(niche.completionTargetPct);
    setRewatchRatePct(niche.rewatchPotentialPct);
    if (niche.rpmMidEur > 0) {
      setRpmEur(niche.rpmMidEur);
    }
  };

  return (
    <div className="max-w-[1280px] mx-auto px-5 md:px-10 py-10 md:py-14 space-y-14">
      <section className="pb-8 border-b border-[#E2E2DE]">
        <p className="text-[12px] font-medium text-[#5F5F5B] mb-3">
          Format-Matrix · 8 bewertete KI-Nischen
        </p>
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <h1 className="font-serif text-[clamp(2rem,3.6vw,3.1rem)] font-medium leading-[1.08] text-[#111110] max-w-[18ch]">
            Welche Nische passt zu deinem Ziel?
          </h1>
          <p className="text-[15px] leading-[1.65] text-[#454542] max-w-[46ch]">
            Vergleiche globale Loop-Formate mit DACH-spezifischen
            Creator-Rewards-Serien. Wähle ein Format aus, um die fertigen
            Bild- und Bewegungs-Prompts zu kopieren oder direkt ins Studio zu laden.
          </p>
        </div>

        <div className="mt-8 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-1 p-1 bg-[#EAEAE6] rounded-sm">
              {REGION_OPTIONS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setRegionFilter(opt)}
                  className={`px-3 py-1.5 text-[13px] font-medium rounded-sm whitespace-nowrap shrink-0 cursor-pointer transition-colors min-h-[36px] ${
                    regionFilter === opt
                      ? 'bg-white text-[#111110] shadow-xs'
                      : 'text-[#5F5F5B] hover:text-[#111110]'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#EAEAE6] rounded-sm overflow-x-auto max-w-full">
              {DURATION_OPTIONS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setDurationFilter(opt)}
                  className={`px-3 py-1.5 text-[13px] font-medium rounded-sm whitespace-nowrap shrink-0 cursor-pointer transition-colors min-h-[36px] ${
                    durationFilter === opt
                      ? 'bg-white text-[#111110] shadow-xs'
                      : 'text-[#5F5F5B] hover:text-[#111110]'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>

          <div className="relative w-full lg:w-[280px]">
            <Search
              className="w-4 h-4 text-[#5F5F5B] absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <label htmlFor="niche-search" className="sr-only">
              Nischen durchsuchen
            </label>
            <input
              id="niche-search"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Format oder Thema filtern..."
              className="w-full pl-9 pr-3 py-2 text-[13.5px] bg-white border border-[#D4D4CE] rounded-sm text-[#111110] placeholder:text-[#787873] min-h-[40px]"
            />
          </div>
        </div>
      </section>

      {filteredNiches.length === 0 ? (
        <section className="py-14 text-center bg-white border border-[#E2E2DE]">
          <p className="font-serif text-[21px] text-[#111110]">
            Keine passenden Formate gefunden
          </p>
          <p className="mt-2 text-[14px] text-[#5F5F5B]">
            Passe die Region, die Laufzeit oder den Suchbegriff an.
          </p>
          <button
            type="button"
            onClick={() => {
              setRegionFilter('Alle');
              setDurationFilter('Alle');
              setSearchQuery('');
            }}
            className="mt-5 px-4 py-2 text-[13px] font-medium bg-[#111110] text-white rounded-sm cursor-pointer min-h-[40px]"
          >
            Filter zurücksetzen
          </button>
        </section>
      ) : (
        <>
          {featuredNiches.length > 0 && (
            <section aria-label="Visuelle Top-Formate">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                {featuredNiches.map((niche) => {
                  const isSelected = niche.id === selectedNiche.id;
                  return (
                    <button
                      key={niche.id}
                      type="button"
                      onClick={() => applyNicheToCalculator(niche)}
                      className={`group text-left bg-white border transition-colors cursor-pointer flex flex-col ${
                        isSelected
                          ? 'border-[#1B3F8B]'
                          : 'border-[#E2E2DE] hover:border-[#9E9E98]'
                      }`}
                    >
                      <div className="aspect-[4/3] w-full overflow-hidden bg-[#EAEAE6]">
                        <SafeImage
                          src={niche.imagePath}
                          alt={niche.title}
                          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                      </div>
                      <div className="p-4 flex flex-col flex-1">
                        <div className="text-[11.5px] text-[#5F5F5B] mb-1.5">
                          {niche.region} · {niche.durationCategory}
                        </div>
                        <h3 className="font-serif text-[18px] font-medium leading-[1.25] text-[#111110]">
                          {niche.title}
                        </h3>
                        <div className="mt-auto pt-3 flex items-center justify-between text-[12px] font-mono tabular-nums text-[#454542] border-t border-[#EFEFED]">
                          <span>Ziel {niche.completionTargetPct}%</span>
                          <span>Rewatch {niche.rewatchPotentialPct}%</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-7 overflow-x-auto">
              <h2 className="font-serif text-[22px] font-medium text-[#111110] mb-4">
                Vollständige Vergleichstabelle ({filteredNiches.length})
              </h2>
              <table className="w-full text-left border-collapse bg-white border border-[#E2E2DE]">
                <thead>
                  <tr className="bg-[#EFEFED] border-b border-[#E2E2DE]">
                    <th className="py-3 px-4 text-[12px] font-semibold text-[#111110]">
                      Format
                    </th>
                    <th className="py-3 px-3 text-[12px] font-semibold text-[#111110] whitespace-nowrap">
                      Markt
                    </th>
                    <th className="py-3 px-3 text-[12px] font-semibold text-[#111110] whitespace-nowrap">
                      Länge
                    </th>
                    <th className="py-3 px-3 text-[12px] font-semibold text-[#111110] whitespace-nowrap">
                      Aufwand
                    </th>
                    <th className="py-3 px-3 text-[12px] font-semibold text-[#111110] whitespace-nowrap">
                      Rewards
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredNiches.map((niche) => {
                    const active = niche.id === selectedNiche.id;
                    return (
                      <tr
                        key={niche.id}
                        className={`border-b border-[#E2E2DE] last:border-b-0 transition-colors ${
                          active ? 'bg-[#EDF2FA]' : 'hover:bg-[#F9F9F7]'
                        }`}
                      >
                        <td className="py-3.5 px-4">
                          <button
                            type="button"
                            onClick={() => applyNicheToCalculator(niche)}
                            className="text-left font-medium text-[14px] text-[#111110] hover:text-[#1B3F8B] cursor-pointer"
                          >
                            {niche.title}
                          </button>
                          <div className="text-[12px] text-[#5F5F5B] mt-0.5">
                            {niche.category} · RPM: {niche.rpmEstimateEur}
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-[13px] text-[#454542] whitespace-nowrap">
                          {niche.region}
                        </td>
                        <td className="py-3.5 px-3 text-[13px] font-mono tabular-nums text-[#454542] whitespace-nowrap">
                          {niche.targetSeconds}s
                        </td>
                        <td className="py-3.5 px-3 text-[13px] text-[#454542] whitespace-nowrap">
                          {niche.difficulty}
                        </td>
                        <td className="py-3.5 px-3 text-[12.5px] text-[#454542]">
                          {niche.creatorRewardsEligible}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <aside className="lg:col-span-5 bg-white border border-[#E2E2DE] p-6 space-y-6">
              <div className="pb-4 border-b border-[#E2E2DE]">
                <div className="text-[12px] text-[#5F5F5B]">
                  {selectedNiche.category} · {selectedNiche.region} · {selectedNiche.targetSeconds} Sek.
                </div>
                <h3 className="mt-1 font-serif text-[26px] font-medium leading-tight text-[#111110]">
                  {selectedNiche.title}
                </h3>
                <p className="mt-3 text-[14.5px] leading-[1.6] text-[#2F2F2C]">
                  {selectedNiche.whyItWorks}
                </p>
              </div>

              <div className="space-y-4 text-[13.5px] leading-[1.6]">
                <div>
                  <div className="font-semibold text-[#111110] mb-1">
                    Beispiel-Hook (0–3 Sek.)
                  </div>
                  <p className="italic text-[#454542]">{selectedNiche.hookExample}</p>
                </div>

                <div>
                  <div className="font-semibold text-[#111110] mb-1">
                    DACH-Empfehlung
                  </div>
                  <p className="text-[#454542]">{selectedNiche.dachTip}</p>
                </div>

                <div>
                  <div className="font-semibold text-[#111110] mb-1">
                    Empfohlener Tool-Stack
                  </div>
                  <p className="text-[#454542]">
                    {selectedNiche.recommendedStack.join(' · ')}
                  </p>
                </div>
              </div>

              <div className="space-y-3 pt-2 border-t border-[#E2E2DE]">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-[12px] font-semibold text-[#111110]">
                      Bild-Prompt-Vorlage (9:16)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        copyPrompt(`img-${selectedNiche.id}`, selectedNiche.visualPromptBlueprint)
                      }
                      className="inline-flex items-center gap-1 text-[12px] text-[#1B3F8B] hover:underline cursor-pointer min-h-[32px]"
                    >
                      {copiedKey === `img-${selectedNiche.id}` ? (
                        <>
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          Kopiert
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          Kopieren
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="p-3 bg-[#F6F6F4] border border-[#E2E2DE] text-[11.5px] font-mono leading-[1.55] text-[#2F2F2C] whitespace-pre-wrap">
                    {selectedNiche.visualPromptBlueprint}
                  </pre>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-[12px] font-semibold text-[#111110]">
                      Motion- &amp; Audio-Prompt
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        copyPrompt(`mot-${selectedNiche.id}`, selectedNiche.motionPromptBlueprint)
                      }
                      className="inline-flex items-center gap-1 text-[12px] text-[#1B3F8B] hover:underline cursor-pointer min-h-[32px]"
                    >
                      {copiedKey === `mot-${selectedNiche.id}` ? (
                        <>
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          Kopiert
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          Kopieren
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="p-3 bg-[#F6F6F4] border border-[#E2E2DE] text-[11.5px] font-mono leading-[1.55] text-[#2F2F2C] whitespace-pre-wrap">
                    {selectedNiche.motionPromptBlueprint}
                  </pre>
                </div>
              </div>

              <div className="p-3.5 bg-[#FAF4F4] border border-[#E8D2D2] text-[12.5px] leading-[1.5] text-[#7A1D20]">
                <span className="font-semibold">Hinweis: </span>
                {selectedNiche.riskWarning}
              </div>

              <button
                type="button"
                onClick={() => onOpenInStudio(selectedNiche)}
                className="w-full py-3 px-4 bg-[#1B3F8B] hover:bg-[#14306C] text-white text-[13.5px] font-medium rounded-sm transition-colors cursor-pointer min-h-[44px] inline-flex items-center justify-center gap-2"
              >
                Skript für dieses Format erstellen
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </aside>
          </section>
        </>
      )}

      <section
        aria-labelledby="calculator-heading"
        className="pt-12 border-t border-[#E2E2DE]"
      >
        <div className="mb-8">
          <p className="text-[12px] font-medium text-[#5F5F5B] mb-2">
            Szenario-Modell · Interaktiver Rechner
          </p>
          <h2
            id="calculator-heading"
            className="font-serif text-[28px] md:text-[32px] font-medium text-[#111110]"
          >
            Retention- &amp; Creator-Rewards-Prognose
          </h2>
          <p className="mt-2 text-[14.5px] text-[#454542] max-w-[62ch]">
            Teste, wie sich Videolänge (60s-Hürde), Completion Rate, Rewatch-Rate
            und RPM realistisch auf Einstufung und potenzielle Rewards-Einnahmen
            auswirken.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-7 bg-white border border-[#E2E2DE] p-6 md:p-8 grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div>
              <label
                htmlFor="calc-views"
                className="flex items-center justify-between text-[13px] font-medium text-[#111110] mb-2"
              >
                <span>Monatliche Views</span>
                <span className="font-mono tabular-nums text-[#1B3F8B]">
                  {formatNumber(monthlyViews)}
                </span>
              </label>
              <input
                id="calc-views"
                type="range"
                min={10000}
                max={5000000}
                step={10000}
                value={monthlyViews}
                onChange={(e) => setMonthlyViews(Number(e.target.value))}
                className="w-full accent-[#1B3F8B]"
              />
            </div>

            <div>
              <label
                htmlFor="calc-duration"
                className="flex items-center justify-between text-[13px] font-medium text-[#111110] mb-2"
              >
                <span>Videolänge (Sek.)</span>
                <span className="font-mono tabular-nums text-[#1B3F8B]">
                  {videoDurationSec}s
                </span>
              </label>
              <input
                id="calc-duration"
                type="range"
                min={12}
                max={120}
                step={1}
                value={videoDurationSec}
                onChange={(e) => setVideoDurationSec(Number(e.target.value))}
                className="w-full accent-[#1B3F8B]"
              />
            </div>

            <div>
              <label
                htmlFor="calc-completion"
                className="flex items-center justify-between text-[13px] font-medium text-[#111110] mb-2"
              >
                <span>Completion Rate</span>
                <span className="font-mono tabular-nums text-[#1B3F8B]">
                  {completionRatePct}%
                </span>
              </label>
              <input
                id="calc-completion"
                type="range"
                min={15}
                max={100}
                step={1}
                value={completionRatePct}
                onChange={(e) => setCompletionRatePct(Number(e.target.value))}
                className="w-full accent-[#1B3F8B]"
              />
            </div>

            <div>
              <label
                htmlFor="calc-rewatch"
                className="flex items-center justify-between text-[13px] font-medium text-[#111110] mb-2"
              >
                <span>Rewatch-Rate</span>
                <span className="font-mono tabular-nums text-[#1B3F8B]">
                  {rewatchRatePct}%
                </span>
              </label>
              <input
                id="calc-rewatch"
                type="range"
                min={0}
                max={60}
                step={1}
                value={rewatchRatePct}
                onChange={(e) => setRewatchRatePct(Number(e.target.value))}
                className="w-full accent-[#1B3F8B]"
              />
            </div>

            <div>
              <label
                htmlFor="calc-rpm"
                className="flex items-center justify-between text-[13px] font-medium text-[#111110] mb-2"
              >
                <span>Geschätzter RPM (€)</span>
                <span className="font-mono tabular-nums text-[#1B3F8B]">
                  {formatEur(rpmEur)}
                </span>
              </label>
              <input
                id="calc-rpm"
                type="range"
                min={0.1}
                max={1.8}
                step={0.05}
                value={rpmEur}
                onChange={(e) => setRpmEur(Number(e.target.value))}
                className="w-full accent-[#1B3F8B]"
              />
            </div>

            <div>
              <label
                htmlFor="calc-qualified"
                className="flex items-center justify-between text-[13px] font-medium text-[#111110] mb-2"
              >
                <span>Qualifizierte Views (%)</span>
                <span className="font-mono tabular-nums text-[#1B3F8B]">
                  {qualifiedViewRatioPct}%
                </span>
              </label>
              <input
                id="calc-qualified"
                type="range"
                min={20}
                max={75}
                step={1}
                value={qualifiedViewRatioPct}
                onChange={(e) => setQualifiedViewRatioPct(Number(e.target.value))}
                className="w-full accent-[#1B3F8B]"
              />
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-[#E2E2DE] p-6 md:p-8 space-y-6">
            <div>
              <div className="text-[12px] text-[#5F5F5B]">Algorithmus-Stufe</div>
              <div className="mt-1 font-serif text-[26px] font-medium text-[#111110]">
                {projection.viralTier}
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-4 py-5 border-y border-[#E2E2DE]">
              <div>
                <dt className="text-[12px] text-[#5F5F5B]">Creator-Rewards-Schätzung</dt>
                <dd className="mt-1 font-mono tabular-nums text-[22px] font-medium text-[#111110]">
                  {formatEur(projection.estimatedRevenueEur)}
                </dd>
              </div>
              <div>
                <dt className="text-[12px] text-[#5F5F5B]">Ø Watchtime / Aufruf</dt>
                <dd className="mt-1 font-mono tabular-nums text-[22px] font-medium text-[#111110]">
                  {projection.avgWatchTimeSec}s
                </dd>
              </div>
              <div>
                <dt className="text-[12px] text-[#5F5F5B]">Qualifizierte Views</dt>
                <dd className="mt-1 font-mono tabular-nums text-[16px] text-[#454542]">
                  {formatNumber(projection.qualifiedViews)}
                </dd>
              </div>
              <div>
                <dt className="text-[12px] text-[#5F5F5B]">60s-Längenregel</dt>
                <dd
                  className={`mt-1 text-[13.5px] font-medium ${
                    projection.creatorRewardsEligible
                      ? 'text-[#14532D]'
                      : 'text-[#9B2226]'
                  }`}
                >
                  {projection.creatorRewardsEligible ? 'Erfüllt (≥ 60s)' : 'Nicht erfüllt (< 60s)'}
                </dd>
              </div>
            </dl>

            <p className="text-[13.5px] leading-[1.6] text-[#454542]">
              {projection.recommendation}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
