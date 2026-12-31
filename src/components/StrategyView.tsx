import { useState } from 'react';
import { ArrowUpRight, ArrowRight } from 'lucide-react';
import { RESEARCH_CITATIONS, STRATEGY_CHAPTERS } from '../data/strategyData';
import type { AppTab } from '../types/strategy';
import { SafeImage } from './SafeImage';

interface StrategyViewProps {
  onNavigate: (tab: AppTab) => void;
}

const BENCHMARKS = [
  {
    value: '1,5 Sek.',
    label: 'Entscheidungsfenster',
    detail: 'Stop-Rate gegen den Swipe',
  },
  {
    value: '70%+',
    label: 'Ziel-Completion',
    detail: 'Bis zum letzten Frame halten',
  },
  {
    value: '15–20%',
    label: 'Rewatch-Signal',
    detail: 'Löst breite FYP-Skalierung aus',
  },
  {
    value: '≥ 60 Sek.',
    label: 'Creator Rewards',
    detail: 'Mindestlänge für Monetarisierung',
  },
];

export function StrategyView({ onNavigate }: StrategyViewProps) {
  const [activeChapterId, setActiveChapterId] = useState<string>(STRATEGY_CHAPTERS[0].id);

  const activeChapter =
    STRATEGY_CHAPTERS.find((c) => c.id === activeChapterId) ?? STRATEGY_CHAPTERS[0];
  const chapterIndex = STRATEGY_CHAPTERS.findIndex((c) => c.id === activeChapter.id);
  const progressPct = ((chapterIndex + 1) / STRATEGY_CHAPTERS.length) * 100;

  const activeCitations = RESEARCH_CITATIONS.filter((c) =>
    activeChapter.citationIds.includes(c.id)
  );

  const goNextChapter = () => {
    const next = STRATEGY_CHAPTERS[chapterIndex + 1];
    if (next) {
      setActiveChapterId(next.id);
      document.getElementById('dossier-reader')?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const goPrevChapter = () => {
    const prev = STRATEGY_CHAPTERS[chapterIndex - 1];
    if (prev) {
      setActiveChapterId(prev.id);
      document.getElementById('dossier-reader')?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <div className="max-w-[1280px] mx-auto px-5 md:px-10 py-10 md:py-14">
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch pb-10 border-b border-[#E2E2DE]">
        <div className="lg:col-span-6 flex flex-col justify-between gap-8">
          <div>
            <p className="text-[12px] font-medium tracking-[0.06em] text-[#5F5F5B] mb-5">
              Forschungs-Dossier · Stand 2026 · DACH &amp; Global
            </p>
            <h1 className="font-serif text-[clamp(2.35rem,4.4vw,3.8rem)] leading-[1.06] font-medium tracking-[-0.02em] text-[#111110]">
              Virale KI-Videos auf TikTok strategisch produzieren
            </h1>
            <p className="mt-6 text-[16px] leading-[1.68] text-[#454542] max-w-[54ch]">
              Eine vollständige, quellenbasierte Auswertung aktueller Formate,
              Algorithmus-Schwellen, EU-AI-Act-Regeln und der konkreten
              Produktions-Pipeline, mit der KI-gestützte Kanäle heute über den
              200-View-Test hinauswachsen.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('studio')}
              className="px-6 py-3 bg-[#1B3F8B] hover:bg-[#14306C] text-white text-[14px] font-medium rounded-sm transition-colors duration-150 cursor-pointer min-h-[44px] inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              Produktionspaket erstellen
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('nischen')}
              className="px-5 py-3 bg-white hover:bg-[#EFEFED] border border-[#D4D4CE] text-[#111110] text-[14px] font-medium rounded-sm transition-colors duration-150 cursor-pointer min-h-[44px] whitespace-nowrap shrink-0"
            >
              Nischen-Matrix vergleichen
            </button>
          </div>
        </div>

        <figure className="lg:col-span-6 flex flex-col">
          <div className="relative flex-1 min-h-[280px] lg:min-h-[380px] bg-[#E8E7E3] overflow-hidden border border-[#E2E2DE]">
            <SafeImage
              src="/src/assets/images/hero_ai_cinema_1798672441872.jpg"
              alt="Minimalistisches Filmregie-Pult vor einem beleuchteten vertikalen Set"
              className="w-full h-full object-cover"
              fallbackLabel="KI-Filmregie & Produktionspipeline"
            />
          </div>
          <figcaption className="text-[12px] italic font-serif text-[#5F5F5B] mt-2.5">
            Regie vor Automatisierung: KI liefert Skript, Szenen und Audio – menschliches Tempo entscheidet über Reichweite.
          </figcaption>
        </figure>
      </section>

      <section
        aria-label="Zentrale Algorithmus-Benchmarks"
        className="grid grid-cols-2 lg:grid-cols-4 border-b border-[#E2E2DE]"
      >
        {BENCHMARKS.map((item, idx) => (
          <div
            key={item.label}
            className={`py-7 ${
              idx % 2 === 1 ? 'pl-6 border-l border-[#E2E2DE]' : 'pr-6'
            } ${idx >= 2 ? 'border-t lg:border-t-0 border-[#E2E2DE]' : ''} ${
              idx > 0 ? 'lg:pl-8 lg:border-l lg:border-[#E2E2DE]' : 'lg:pr-8'
            }`}
          >
            <div className="font-mono tabular-nums text-[28px] md:text-[32px] font-medium tracking-tight text-[#111110]">
              {item.value}
            </div>
            <div className="mt-1 text-[13px] font-semibold text-[#111110]">
              {item.label}
            </div>
            <div className="mt-0.5 text-[12px] text-[#5F5F5B]">{item.detail}</div>
          </div>
        ))}
      </section>

      <section id="dossier-reader" className="pt-12 scroll-mt-24">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-[#E2E2DE]">
          <div>
            <p className="text-[12px] font-medium text-[#5F5F5B] mb-2">
              Vollständiger Strategie-Leitfaden · 7 Kapitel
            </p>
            <h2 className="font-serif text-[28px] md:text-[34px] font-medium text-[#111110] leading-tight">
              Ausführliche Analyse &amp; Umsetzungsplan
            </h2>
          </div>
          <div className="text-[12px] font-mono tabular-nums text-[#5F5F5B]">
            Kapitel {chapterIndex + 1} von {STRATEGY_CHAPTERS.length}
          </div>
        </div>

        <div className="h-[2px] w-full bg-[#E2E2DE] mb-8" aria-hidden="true">
          <div
            className="h-full bg-[#1B3F8B] transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div
          role="tablist"
          aria-label="Strategie-Kapitel"
          className="flex items-center gap-2 overflow-x-auto pb-4 mb-10 border-b border-[#E2E2DE]"
        >
          {STRATEGY_CHAPTERS.map((chapter) => {
            const isActive = chapter.id === activeChapter.id;
            return (
              <button
                key={chapter.id}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => setActiveChapterId(chapter.id)}
                className={`px-3.5 py-2 text-[13px] font-medium whitespace-nowrap shrink-0 rounded-sm transition-colors duration-150 cursor-pointer min-h-[40px] ${
                  isActive
                    ? 'bg-[#111110] text-white'
                    : 'bg-white text-[#454542] border border-[#E2E2DE] hover:border-[#111110] hover:text-[#111110]'
                }`}
              >
                <span className="font-mono tabular-nums mr-1.5 opacity-75">
                  {chapter.index}.
                </span>
                {chapter.shortTitle}
              </button>
            );
          })}
        </div>

        <article className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
          <div className="lg:col-span-8">
            <div className="flex items-center gap-2 text-[12px] text-[#5F5F5B] mb-3">
              <span className="font-mono tabular-nums">Kapitel {activeChapter.index}</span>
              <span aria-hidden="true">·</span>
              <span>{activeChapter.readTime} Lesezeit</span>
            </div>

            <h3 className="font-serif text-[30px] md:text-[38px] font-medium leading-[1.12] tracking-[-0.015em] text-[#111110]">
              {activeChapter.title}
            </h3>
            <p className="mt-4 text-[17px] leading-[1.55] text-[#454542] max-w-[65ch]">
              {activeChapter.subtitle}
            </p>

            <div className="mt-8 pt-8 border-t border-[#E2E2DE]">
              <p className="editorial-dropcap text-[16px] leading-[1.78] text-[#1E1E1C] max-w-[68ch]">
                {activeChapter.lead}
              </p>
            </div>

            <div className="mt-10 space-y-10">
              {activeChapter.sections.map((section) => (
                <section key={section.heading} className="space-y-4">
                  <h4 className="font-serif text-[22px] md:text-[25px] font-medium text-[#111110]">
                    {section.heading}
                  </h4>
                  <p className="text-[15.5px] leading-[1.75] text-[#2F2F2C] max-w-[68ch]">
                    {section.body}
                  </p>

                  {section.bullets && (
                    <ul className="space-y-3 pt-1 max-w-[68ch]">
                      {section.bullets.map((bullet) => (
                        <li
                          key={bullet}
                          className="pl-5 relative text-[15px] leading-[1.68] text-[#2F2F2C]"
                        >
                          <span
                            aria-hidden="true"
                            className="absolute left-0 top-[0.65rem] w-2 h-[1px] bg-[#1B3F8B]"
                          />
                          {bullet}
                        </li>
                      ))}
                    </ul>
                  )}

                  {section.dataTable && (
                    <div className="overflow-x-auto pt-3">
                      <table className="w-full text-left border-collapse border border-[#E2E2DE] bg-white">
                        <thead>
                          <tr className="bg-[#EFEFED] border-b border-[#E2E2DE]">
                            {section.dataTable.columns.map((col) => (
                              <th
                                key={col}
                                className="py-3 px-4 text-[12px] font-semibold text-[#111110] whitespace-nowrap"
                              >
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {section.dataTable.rows.map((row) => (
                            <tr
                              key={row[0]}
                              className="border-b border-[#E2E2DE] last:border-b-0"
                            >
                              {row.map((cell, cellIdx) => (
                                <td
                                  key={`${row[0]}-${cellIdx}`}
                                  className={`py-3.5 px-4 text-[13.5px] leading-[1.5] align-top ${
                                    cellIdx === 0
                                      ? 'font-medium text-[#111110]'
                                      : 'text-[#454542]'
                                  }`}
                                >
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {section.pullQuote && (
                    <blockquote className="my-8 py-6 border-y border-[#D4D4CE]">
                      <p className="font-serif italic text-[21px] md:text-[24px] leading-[1.42] text-[#111110] max-w-[42ch]">
                        „{section.pullQuote.text}“
                      </p>
                      <footer className="mt-3 text-[12px] text-[#5F5F5B]">
                        — {section.pullQuote.attribution}
                      </footer>
                    </blockquote>
                  )}
                </section>
              ))}
            </div>

            <div className="mt-12 pt-8 border-t border-[#E2E2DE] flex items-center justify-between gap-4">
              <button
                type="button"
                onClick={goPrevChapter}
                disabled={chapterIndex === 0}
                className="px-4 py-2.5 text-[13px] font-medium bg-white border border-[#D4D4CE] text-[#111110] rounded-sm hover:bg-[#EFEFED] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer min-h-[42px] whitespace-nowrap shrink-0"
              >
                Vorheriges Kapitel
              </button>
              {chapterIndex < STRATEGY_CHAPTERS.length - 1 ? (
                <button
                  type="button"
                  onClick={goNextChapter}
                  className="px-5 py-2.5 text-[13px] font-medium bg-[#111110] text-white rounded-sm hover:bg-[#2A2A27] cursor-pointer min-h-[42px] whitespace-nowrap shrink-0 inline-flex items-center gap-2"
                >
                  Weiter: {STRATEGY_CHAPTERS[chapterIndex + 1].shortTitle}
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate('plan')}
                  className="px-5 py-2.5 text-[13px] font-medium bg-[#1B3F8B] text-white rounded-sm hover:bg-[#14306C] cursor-pointer min-h-[42px] whitespace-nowrap shrink-0 inline-flex items-center gap-2"
                >
                  30-Tage-Plan starten
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <aside className="lg:col-span-4 space-y-8 lg:sticky lg:top-24">
            <div className="bg-white border border-[#E2E2DE] p-6">
              <h4 className="text-[12px] font-semibold tracking-[0.04em] text-[#5F5F5B] pb-3 border-b border-[#E2E2DE]">
                Kernwerte zu Kapitel {activeChapter.index}
              </h4>
              <dl className="divide-y divide-[#E2E2DE]">
                {activeChapter.marginNotes.map((note) => (
                  <div key={note.label} className="py-4 first:pt-4 last:pb-0">
                    <dt className="text-[12px] text-[#5F5F5B]">{note.label}</dt>
                    <dd className="mt-1 font-mono tabular-nums text-[20px] font-medium text-[#111110]">
                      {note.value}
                    </dd>
                    <p className="mt-1 text-[13px] leading-[1.5] text-[#454542]">
                      {note.note}
                    </p>
                  </div>
                ))}
              </dl>
            </div>

            <div className="border-t border-[#E2E2DE] pt-6">
              <h4 className="text-[12px] font-semibold text-[#5F5F5B] mb-4">
                Verwendete Web-Quellen
              </h4>
              <ul className="space-y-4">
                {activeCitations.map((citation) => (
                  <li key={citation.id} className="text-[13px] leading-[1.5]">
                    <a
                      href={citation.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-[#1B3F8B] hover:underline"
                    >
                      [{citation.id}] {citation.source}
                      <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    </a>
                    <p className="text-[#5F5F5B] mt-0.5 text-[12.5px]">
                      {citation.summary}
                    </p>
                  </li>
                ))}
              </ul>
            </div>

            <div className="bg-[#EFEFED] border border-[#E2E2DE] p-6">
              <h4 className="font-serif text-[19px] font-medium text-[#111110]">
                Direkt in die Umsetzung
              </h4>
              <p className="mt-2 text-[13.5px] leading-[1.6] text-[#454542]">
                Nutze das Live-Studio, um sofort ein komplettes Skript mit
                5 Hooks, Szenen-Prompts und EU-AI-Act-Checkliste zu erstellen.
              </p>
              <div className="mt-4 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('studio')}
                  className="w-full py-2.5 px-4 bg-[#1B3F8B] text-white text-[13px] font-medium rounded-sm hover:bg-[#14306C] cursor-pointer min-h-[42px]"
                >
                  KI-Produktions-Studio öffnen
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('trends')}
                  className="w-full py-2.5 px-4 bg-white border border-[#D4D4CE] text-[#111110] text-[13px] font-medium rounded-sm hover:bg-[#F6F6F4] cursor-pointer min-h-[42px]"
                >
                  Live-Trend-Suche starten
                </button>
              </div>
            </div>
          </aside>
        </article>
      </section>

      <section className="mt-20 pt-10 border-t border-[#E2E2DE]">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
          <h2 className="font-serif text-[24px] font-medium text-[#111110]">
            Vollständiges Quellenverzeichnis dieser Recherche
          </h2>
          <span className="text-[12px] text-[#5F5F5B]">
            8 recherchierte Web-Bündel · Aktualisiert über Live-Suche
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-4">
          {RESEARCH_CITATIONS.map((c) => (
            <div
              key={c.id}
              className="py-3 border-b border-[#E2E2DE] flex items-start justify-between gap-4"
            >
              <div>
                <a
                  href={c.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[13.5px] font-medium text-[#1B3F8B] hover:underline inline-flex items-center gap-1"
                >
                  [{c.id}] {c.source}
                  <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </a>
                <p className="text-[12.5px] text-[#5F5F5B] mt-0.5">{c.summary}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
