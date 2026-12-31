import { useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { INITIAL_COMPLIANCE_CHECKLIST } from '../data/strategyData';
import type { PlanStatus, VideoPlanItem } from '../types/strategy';
import { calculatePlanStats, formatNumber } from '../utils/strategyMath';

interface TrackerViewProps {
  items: VideoPlanItem[];
  onUpdateItem: (day: number, patch: Partial<VideoPlanItem>) => void;
  onResetPlan: () => void;
  checkedCompliance: string[];
  onToggleCompliance: (id: string) => void;
}

const PHASE_FILTERS = [
  'Alle Phasen',
  'Phase 1: Test (Tag 1–10)',
  'Phase 2: Iteration (Tag 11–20)',
  'Phase 3: Skalierung (Tag 21–30)',
] as const;

const STATUS_OPTIONS: PlanStatus[] = [
  'Offen',
  'Skript fertig',
  'Produziert',
  'Gepostet',
];

export function TrackerView({
  items,
  onUpdateItem,
  onResetPlan,
  checkedCompliance,
  onToggleCompliance,
}: TrackerViewProps) {
  const [phaseFilter, setPhaseFilter] =
    useState<(typeof PHASE_FILTERS)[number]>('Alle Phasen');
  const [expandedDay, setExpandedDay] = useState<number | null>(1);

  const stats = useMemo(() => calculatePlanStats(items), [items]);

  const visibleItems = useMemo(() => {
    if (phaseFilter === 'Alle Phasen') return items;
    return items.filter((i) => i.phase === phaseFilter);
  }, [items, phaseFilter]);

  return (
    <div className="max-w-[1280px] mx-auto px-5 md:px-10 py-10 md:py-14 space-y-12">
      <section className="pb-8 border-b border-[#E2E2DE] flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div>
          <p className="text-[12px] font-medium text-[#5F5F5B] mb-2.5">
            30-Video-Validierungsregel · Lokal gespeichert
          </p>
          <h1 className="font-serif text-[clamp(2rem,3.6vw,3.1rem)] font-medium leading-[1.08] text-[#111110]">
            30-Tage-Umsetzungsplan &amp; Tracking
          </h1>
          <p className="mt-3 text-[15px] leading-[1.65] text-[#454542] max-w-[58ch]">
            Dokumentiere jeden einzelnen Test-Upload. Erst nach 30 konsistenten
            Datenpunkten in einer engen Nische zeigt sich zuverlässig, welche
            Hooks über den 200-View-Test skalieren.
          </p>
        </div>

        <button
          type="button"
          onClick={onResetPlan}
          className="px-4 py-2.5 text-[13px] font-medium bg-white border border-[#D4D4CE] hover:bg-[#EFEFED] text-[#111110] rounded-sm cursor-pointer inline-flex items-center gap-2 self-start lg:self-auto min-h-[42px] whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          Plan zurücksetzen
        </button>
      </section>

      <section
        aria-label="Fortschritt im 30-Tage-Plan"
        className="grid grid-cols-2 lg:grid-cols-4 border-y border-[#E2E2DE] bg-white"
      >
        <div className="p-6">
          <div className="text-[12px] text-[#5F5F5B]">Gepostete Videos</div>
          <div className="mt-1 font-mono tabular-nums text-[28px] font-medium text-[#111110]">
            {stats.posted} / {stats.total}
          </div>
          <div className="mt-2 h-1.5 bg-[#E2E2DE]">
            <div
              className="h-full bg-[#1B3F8B] transition-all duration-300"
              style={{ width: `${stats.completionPct}%` }}
            />
          </div>
        </div>

        <div className="p-6 border-l border-[#E2E2DE]">
          <div className="text-[12px] text-[#5F5F5B]">Gesamtaufrufe</div>
          <div className="mt-1 font-mono tabular-nums text-[28px] font-medium text-[#111110]">
            {formatNumber(stats.totalViews)}
          </div>
          <div className="mt-1 text-[12px] text-[#5F5F5B]">
            {stats.readyOrProduced} vorbereitet oder aktiv
          </div>
        </div>

        <div className="p-6 border-t lg:border-t-0 lg:border-l border-[#E2E2DE]">
          <div className="text-[12px] text-[#5F5F5B]">Ø 3s-Hold / Completion</div>
          <div className="mt-1 font-mono tabular-nums text-[28px] font-medium text-[#111110]">
            {stats.avgRetention3s}% / {stats.avgCompletion}%
          </div>
          <div className="mt-1 text-[12px] text-[#5F5F5B]">
            Ziel: &gt;65% / &gt;70%
          </div>
        </div>

        <div className="p-6 border-t border-l lg:border-t-0 border-[#E2E2DE]">
          <div className="text-[12px] text-[#5F5F5B]">KI-Label-Quote</div>
          <div className="mt-1 font-mono tabular-nums text-[28px] font-medium text-[#111110]">
            {stats.labeledRatioPct}%
          </div>
          <div className="mt-1 text-[12px] text-[#5F5F5B]">
            EU AI Act / TikTok AIGC
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        <section className="lg:col-span-8 space-y-5">
          <div className="flex items-center gap-1 p-1 bg-[#EAEAE6] rounded-sm overflow-x-auto">
            {PHASE_FILTERS.map((phase) => (
              <button
                key={phase}
                type="button"
                onClick={() => setPhaseFilter(phase)}
                className={`px-3 py-1.5 text-[12.5px] font-medium rounded-sm whitespace-nowrap shrink-0 cursor-pointer min-h-[36px] ${
                  phaseFilter === phase
                    ? 'bg-white text-[#111110] shadow-xs'
                    : 'text-[#5F5F5B] hover:text-[#111110]'
                }`}
              >
                {phase}
              </button>
            ))}
          </div>

          <div className="bg-white border border-[#E2E2DE] divide-y divide-[#E2E2DE]">
            {visibleItems.map((item) => {
              const isOpen = expandedDay === item.day;
              return (
                <div key={item.day} className="p-4 md:p-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setExpandedDay(isOpen ? null : item.day)}
                      aria-expanded={isOpen}
                      className="text-left flex-1 min-w-0 cursor-pointer"
                    >
                      <div className="flex items-center gap-2 text-[12px] text-[#5F5F5B]">
                        <span className="font-mono tabular-nums font-semibold text-[#111110]">
                          Tag {String(item.day).padStart(2, '0')}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{item.format}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {item.targetDurationSec}s
                        </span>
                      </div>
                      <div className="mt-1 font-medium text-[15px] text-[#111110] truncate">
                        {item.topic}
                      </div>
                    </button>

                    <div className="flex items-center gap-3 shrink-0">
                      <label htmlFor={`status-day-${item.day}`} className="sr-only">
                        Status Tag {item.day}
                      </label>
                      <select
                        id={`status-day-${item.day}`}
                        value={item.status}
                        onChange={(e) =>
                          onUpdateItem(item.day, {
                            status: e.target.value as PlanStatus,
                          })
                        }
                        className="px-2.5 py-1.5 text-[12.5px] font-medium bg-[#F6F6F4] border border-[#D4D4CE] rounded-sm text-[#111110] min-h-[36px]"
                      >
                        {STATUS_OPTIONS.map((status) => (
                          <option key={status} value={status}>
                            {status}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="mt-4 pt-4 border-t border-[#EFEFED] grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="sm:col-span-2">
                        <label
                          htmlFor={`topic-${item.day}`}
                          className="block text-[12px] font-medium text-[#5F5F5B] mb-1"
                        >
                          Thema / Episodentitel
                        </label>
                        <input
                          id={`topic-${item.day}`}
                          type="text"
                          value={item.topic}
                          onChange={(e) =>
                            onUpdateItem(item.day, { topic: e.target.value })
                          }
                          className="w-full px-3 py-2 text-[13.5px] bg-[#F9F9F7] border border-[#D4D4CE] rounded-sm text-[#111110]"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label
                          htmlFor={`hook-${item.day}`}
                          className="block text-[12px] font-medium text-[#5F5F5B] mb-1"
                        >
                          Hook (0–3s)
                        </label>
                        <input
                          id={`hook-${item.day}`}
                          type="text"
                          value={item.hook}
                          onChange={(e) =>
                            onUpdateItem(item.day, { hook: e.target.value })
                          }
                          className="w-full px-3 py-2 text-[13.5px] bg-[#F9F9F7] border border-[#D4D4CE] rounded-sm text-[#111110]"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={`views-${item.day}`}
                          className="block text-[12px] font-medium text-[#5F5F5B] mb-1"
                        >
                          Views (nach 48h)
                        </label>
                        <input
                          id={`views-${item.day}`}
                          type="number"
                          min={0}
                          value={item.views ?? ''}
                          onChange={(e) =>
                            onUpdateItem(item.day, {
                              views:
                                e.target.value === ''
                                  ? null
                                  : Math.max(0, Number(e.target.value)),
                            })
                          }
                          placeholder="z. B. 14200"
                          className="w-full px-3 py-2 text-[13.5px] font-mono tabular-nums bg-[#F9F9F7] border border-[#D4D4CE] rounded-sm text-[#111110]"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor={`ret3-${item.day}`}
                            className="block text-[12px] font-medium text-[#5F5F5B] mb-1"
                          >
                            3s-Hold (%)
                          </label>
                          <input
                            id={`ret3-${item.day}`}
                            type="number"
                            min={0}
                            max={100}
                            value={item.retention3sPct ?? ''}
                            onChange={(e) =>
                              onUpdateItem(item.day, {
                                retention3sPct:
                                  e.target.value === ''
                                    ? null
                                    : Math.min(100, Math.max(0, Number(e.target.value))),
                              })
                            }
                            placeholder="68"
                            className="w-full px-2.5 py-2 text-[13.5px] font-mono tabular-nums bg-[#F9F9F7] border border-[#D4D4CE] rounded-sm text-[#111110]"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`comp-${item.day}`}
                            className="block text-[12px] font-medium text-[#5F5F5B] mb-1"
                          >
                            Completion (%)
                          </label>
                          <input
                            id={`comp-${item.day}`}
                            type="number"
                            min={0}
                            max={100}
                            value={item.completionPct ?? ''}
                            onChange={(e) =>
                              onUpdateItem(item.day, {
                                completionPct:
                                  e.target.value === ''
                                    ? null
                                    : Math.min(100, Math.max(0, Number(e.target.value))),
                              })
                            }
                            placeholder="72"
                            className="w-full px-2.5 py-2 text-[13.5px] font-mono tabular-nums bg-[#F9F9F7] border border-[#D4D4CE] rounded-sm text-[#111110]"
                          />
                        </div>
                      </div>

                      <label className="sm:col-span-2 flex items-center gap-2 text-[13px] text-[#2F2F2C] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={item.aiLabelSet}
                          onChange={(e) =>
                            onUpdateItem(item.day, { aiLabelSet: e.target.checked })
                          }
                          className="accent-[#1B3F8B]"
                        />
                        <span>AIGC- / KI-Label beim Upload aktiviert</span>
                      </label>

                      <div className="sm:col-span-2">
                        <label
                          htmlFor={`notes-${item.day}`}
                          className="block text-[12px] font-medium text-[#5F5F5B] mb-1"
                        >
                          Lernpunkte &amp; Notizen
                        </label>
                        <textarea
                          id={`notes-${item.day}`}
                          rows={2}
                          value={item.notes}
                          onChange={(e) =>
                            onUpdateItem(item.day, { notes: e.target.value })
                          }
                          placeholder="Was hat funktioniert? Wo sind Zuschauer abgesprungen?"
                          className="w-full px-3 py-2 text-[13.5px] bg-[#F9F9F7] border border-[#D4D4CE] rounded-sm text-[#111110]"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        <aside className="lg:col-span-4 space-y-6 lg:sticky lg:top-24">
          <div className="bg-white border border-[#E2E2DE] p-6">
            <h2 className="font-serif text-[21px] font-medium text-[#111110] pb-3 border-b border-[#E2E2DE]">
              Checkliste vor jedem Upload
            </h2>
            <p className="mt-3 text-[13px] text-[#5F5F5B]">
              {checkedCompliance.length} von {INITIAL_COMPLIANCE_CHECKLIST.length} Punkten
              geprüft
            </p>
            <ul className="mt-4 divide-y divide-[#EFEFED]">
              {INITIAL_COMPLIANCE_CHECKLIST.map((check) => {
                const isChecked = checkedCompliance.includes(check.id);
                return (
                  <li key={check.id} className="py-3 first:pt-1 last:pb-0">
                    <label className="flex items-start gap-2.5 text-[13.5px] leading-[1.45] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => onToggleCompliance(check.id)}
                        className="mt-1 accent-[#1B3F8B]"
                      />
                      <span
                        className={
                          isChecked
                            ? 'line-through text-[#787873]'
                            : 'text-[#2F2F2C]'
                        }
                      >
                        {check.label}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
