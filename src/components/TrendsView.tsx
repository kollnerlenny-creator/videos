import { useState } from 'react';
import { ArrowUpRight, Loader2, Search } from 'lucide-react';

interface TrendResponse {
  query: string;
  rawText: string;
  sources: Array<{ title: string; url: string }>;
  searchedAt: string;
}

const PRESET_QUERIES = [
  'Aktuelle virale KI-Video-Formate auf TikTok im DACH-Raum 2026',
  'TikTok Creator Rewards Program Regeln für KI-Videos und RPM',
  'Neue KI-Videomodelle (Veo 3, Kling, Sora) Vergleich für TikTok Reels',
  'EU AI Act Kennzeichnungspflicht TikTok Creator Deutschland 2026',
];

export function TrendsView() {
  const [query, setQuery] = useState(PRESET_QUERIES[0]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TrendResponse | null>(null);

  const runSearch = async (searchText: string) => {
    const clean = searchText.trim();
    if (clean.length < 3) {
      setError('Bitte gib mindestens 3 Zeichen für die Live-Recherche ein.');
      return;
    }

    setQuery(clean);
    setError(null);
    setIsLoading(true);

    try {
      const response = await fetch('/api/trends/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: clean }),
      });
      const data = (await response.json()) as Partial<TrendResponse> & {
        error?: string;
      };
      if (!response.ok || !data.rawText) {
        setError(data.error || 'Die Trend-Recherche konnte nicht abgeschlossen werden.');
        return;
      }
      setResult({
        query: data.query ?? clean,
        rawText: data.rawText,
        sources: data.sources ?? [],
        searchedAt: data.searchedAt ?? new Date().toISOString(),
      });
    } catch {
      setError('Verbindung zum Server fehlgeschlagen. Bitte versuche es erneut.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runSearch(query);
  };

  return (
    <div className="max-w-[1160px] mx-auto px-5 md:px-10 py-10 md:py-14 space-y-10">
      <section className="pb-8 border-b border-[#E2E2DE]">
        <p className="text-[12px] font-medium text-[#5F5F5B] mb-2.5">
          Live-Web-Recherche · Google Search Grounding
        </p>
        <h1 className="font-serif text-[clamp(2rem,3.6vw,3.1rem)] font-medium leading-[1.08] text-[#111110]">
          Aktuelle KI-Trends auf TikTok abfragen
        </h1>
        <p className="mt-3 text-[15.5px] leading-[1.65] text-[#454542] max-w-[60ch]">
          Das Strategiedossier fasst den aktuellen Stand zusammen – mit dieser
          Live-Suche prüfst du jederzeit frische Entwicklungen, neue Modelle,
          Format-Hypes oder Richtlinien-Updates direkt aus dem Web inklusive
          anklickbarer Quellen.
        </p>

        <form onSubmit={handleSubmit} className="mt-7 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 text-[#5F5F5B] absolute left-3.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <label htmlFor="trend-query" className="sr-only">
              Trend-Suchbegriff
            </label>
            <input
              id="trend-query"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Wonach soll im Netz gesucht werden?"
              className="w-full pl-10 pr-4 py-3 text-[14.5px] bg-white border border-[#D4D4CE] rounded-sm text-[#111110] min-h-[46px]"
            />
          </div>
          <button
            type="submit"
            disabled={isLoading}
            className="px-6 py-3 bg-[#1B3F8B] hover:bg-[#14306C] disabled:opacity-60 text-white text-[14px] font-medium rounded-sm cursor-pointer min-h-[46px] whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-2"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                Recherchiere...
              </>
            ) : (
              'Live suchen'
            )}
          </button>
        </form>

        <div className="mt-4 flex flex-wrap gap-2">
          {PRESET_QUERIES.map((preset) => (
            <button
              key={preset}
              type="button"
              disabled={isLoading}
              onClick={() => void runSearch(preset)}
              className="px-3 py-1.5 text-[12.5px] bg-white hover:bg-[#EFEFED] border border-[#D4D4CE] text-[#2F2F2C] rounded-sm cursor-pointer disabled:opacity-50 min-h-[34px]"
            >
              {preset}
            </button>
          ))}
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="p-4 bg-[#FAF4F4] border border-[#E8D2D2] text-[14px] text-[#7A1D20]"
        >
          {error}
        </div>
      )}

      {isLoading ? (
        <div className="bg-white border border-[#E2E2DE] p-12 text-center">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#1B3F8B] mb-3" />
          <p className="font-serif text-[21px] text-[#111110]">
            Web-Ergebnisse werden ausgewertet...
          </p>
        </div>
      ) : result ? (
        <article className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          <div className="lg:col-span-8 bg-white border border-[#E2E2DE] p-6 md:p-8">
            <div className="text-[12px] text-[#5F5F5B] pb-4 mb-5 border-b border-[#E2E2DE]">
              Suchanfrage: {result.query} ·{' '}
              {new Date(result.searchedAt).toLocaleTimeString('de-DE', {
                hour: '2-digit',
                minute: '2-digit',
              })}{' '}
              Uhr
            </div>
            <div className="text-[15px] leading-[1.78] text-[#1E1E1C] whitespace-pre-wrap">
              {result.rawText}
            </div>
          </div>

          <aside className="lg:col-span-4 bg-white border border-[#E2E2DE] p-6">
            <h2 className="text-[12px] font-semibold text-[#5F5F5B] pb-3 border-b border-[#E2E2DE]">
              Gefundene Web-Quellen ({result.sources.length})
            </h2>
            {result.sources.length === 0 ? (
              <p className="mt-4 text-[13.5px] text-[#5F5F5B]">
                Keine separaten Quellenlinks zurückgegeben.
              </p>
            ) : (
              <ul className="divide-y divide-[#E2E2DE]">
                {result.sources.map((src) => (
                  <li key={src.url} className="py-3.5 first:pt-4 last:pb-0">
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-start gap-1.5 text-[13.5px] font-medium text-[#1B3F8B] hover:underline leading-[1.45]"
                    >
                      <span>{src.title}</span>
                      <ArrowUpRight
                        className="w-3.5 h-3.5 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        </article>
      ) : (
        <div className="bg-white border border-[#E2E2DE] p-10 text-[#5F5F5B] text-[15px] leading-[1.65]">
          Wähle oben eine vorbereitete Forschungsfrage aus oder gib ein eigenes
          Thema ein, um tagesaktuelle KI-TikTok-Erkenntnisse direkt aus dem
          Internet abzurufen.
        </div>
      )}
    </div>
  );
}
