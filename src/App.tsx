/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { Header } from './components/Header';
import { NichesView } from './components/NichesView';
import { StrategyView } from './components/StrategyView';
import { StudioView } from './components/StudioView';
import { TrackerView } from './components/TrackerView';
import { TrendsView } from './components/TrendsView';
import { VideoStudioView } from './components/VideoStudioView';
import { INITIAL_30_DAY_PLAN } from './data/strategyData';
import type {
  AppTab,
  NicheFormat,
  StudioProductionPack,
  VideoPlanItem,
} from './types/strategy';

const STORAGE_PLAN_KEY = 'viraldossier_plan_v1';
const STORAGE_PACKS_KEY = 'viraldossier_packs_v1';
const STORAGE_COMPLIANCE_KEY = 'viraldossier_compliance_v1';

function loadStoredArray<T>(
  key: string,
  fallback: T[],
  validateItem?: (item: unknown) => item is T
): T[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return fallback;
    if (!validateItem) return parsed as T[];
    const valid = parsed.filter(validateItem);
    if (parsed.length > 0 && valid.length === 0) return fallback;
    return valid;
  } catch {
    return fallback;
  }
}

function isPlanItem(item: unknown): item is VideoPlanItem {
  return (
    typeof item === 'object' &&
    item !== null &&
    typeof (item as VideoPlanItem).day === 'number' &&
    typeof (item as VideoPlanItem).status === 'string'
  );
}

function isSavedPack(item: unknown): item is StudioProductionPack {
  return (
    typeof item === 'object' &&
    item !== null &&
    typeof (item as StudioProductionPack).id === 'string' &&
    Array.isArray((item as StudioProductionPack).hooks) &&
    Array.isArray((item as StudioProductionPack).scenes)
  );
}

function isStringItem(item: unknown): item is string {
  return typeof item === 'string';
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('januar');
  const [preselectedNiche, setPreselectedNiche] = useState<NicheFormat | null>(null);

  const [planItems, setPlanItems] = useState<VideoPlanItem[]>(() =>
    loadStoredArray<VideoPlanItem>(STORAGE_PLAN_KEY, INITIAL_30_DAY_PLAN, isPlanItem)
  );
  const [savedPacks, setSavedPacks] = useState<StudioProductionPack[]>(() =>
    loadStoredArray<StudioProductionPack>(STORAGE_PACKS_KEY, [], isSavedPack)
  );
  const [checkedCompliance, setCheckedCompliance] = useState<string[]>(() =>
    loadStoredArray<string>(STORAGE_COMPLIANCE_KEY, ['c1'], isStringItem)
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_PLAN_KEY, JSON.stringify(planItems));
    } catch {
      // Ignore storage quota errors
    }
  }, [planItems]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_PACKS_KEY, JSON.stringify(savedPacks));
    } catch {
      // Ignore storage quota errors
    }
  }, [savedPacks]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_COMPLIANCE_KEY,
        JSON.stringify(checkedCompliance)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [checkedCompliance]);

  const handleSelectTab = (tab: AppTab) => {
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenNicheInStudio = (niche: NicheFormat) => {
    setPreselectedNiche(niche);
    handleSelectTab('studio');
  };

  const handleSavePack = (pack: StudioProductionPack) => {
    setSavedPacks((prev) => [pack, ...prev.filter((p) => p.id !== pack.id)].slice(0, 20));
  };

  const handleDeletePack = (id: string) => {
    setSavedPacks((prev) => prev.filter((p) => p.id !== id));
  };

  const handleAddPackToPlan = (pack: StudioProductionPack) => {
    setPlanItems((prev) => {
      const targetIdx = prev.findIndex((i) => i.status === 'Offen');
      const idx = targetIdx >= 0 ? targetIdx : 0;
      const updated = [...prev];
      updated[idx] = {
        ...updated[idx],
        format: pack.nicheTitle,
        topic: pack.title,
        hook: pack.hooks[0]?.spoken ?? updated[idx].hook,
        targetDurationSec: pack.durationSeconds,
        status: 'Skript fertig',
        notes: pack.strategicAngle,
      };
      return updated;
    });
  };

  const handleUpdatePlanItem = (day: number, patch: Partial<VideoPlanItem>) => {
    setPlanItems((prev) =>
      prev.map((item) => (item.day === day ? { ...item, ...patch } : item))
    );
  };

  const handleResetPlan = () => {
    setPlanItems(INITIAL_30_DAY_PLAN);
  };

  const handleToggleCompliance = (id: string) => {
    setCheckedCompliance((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F6F4] text-[#111110]">
      <Header activeTab={activeTab} onSelectTab={handleSelectTab} />

      <main className="flex-1">
        {activeTab === 'januar' && <VideoStudioView />}
        {activeTab === 'strategie' && (
          <StrategyView onNavigate={handleSelectTab} />
        )}
        {activeTab === 'nischen' && (
          <NichesView onOpenInStudio={handleOpenNicheInStudio} />
        )}
        {activeTab === 'studio' && (
          <StudioView
            preselectedNiche={preselectedNiche}
            savedPacks={savedPacks}
            onSavePack={handleSavePack}
            onDeletePack={handleDeletePack}
            onAddPackToPlan={handleAddPackToPlan}
          />
        )}
        {activeTab === 'trends' && <TrendsView />}
        {activeTab === 'plan' && (
          <TrackerView
            items={planItems}
            onUpdateItem={handleUpdatePlanItem}
            onResetPlan={handleResetPlan}
            checkedCompliance={checkedCompliance}
            onToggleCompliance={handleToggleCompliance}
          />
        )}
      </main>

      <footer className="mt-16 border-t border-[#E2E2DE] bg-white">
        <div className="max-w-[1280px] mx-auto px-5 md:px-10 py-8 flex flex-col md:flex-row md:items-center justify-between gap-4 text-[13px] text-[#5F5F5B]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-serif text-[16px] font-medium text-[#111110]">
              ViralDossier
            </span>
            <span aria-hidden="true">·</span>
            <span>Strategie-Leitfaden &amp; Produktions-Studio für KI-Kurzvideos · Stand 2026</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <button
              type="button"
              onClick={() => handleSelectTab('januar')}
              className="hover:text-[#111110] cursor-pointer"
            >
              Video-Studio
            </button>
            <button
              type="button"
              onClick={() => handleSelectTab('strategie')}
              className="hover:text-[#111110] cursor-pointer"
            >
              Strategie
            </button>
            <button
              type="button"
              onClick={() => handleSelectTab('nischen')}
              className="hover:text-[#111110] cursor-pointer"
            >
              Nischen
            </button>
            <button
              type="button"
              onClick={() => handleSelectTab('studio')}
              className="hover:text-[#111110] cursor-pointer"
            >
              Studio
            </button>
            <button
              type="button"
              onClick={() => handleSelectTab('trends')}
              className="hover:text-[#111110] cursor-pointer"
            >
              Trends
            </button>
            <button
              type="button"
              onClick={() => handleSelectTab('plan')}
              className="hover:text-[#111110] cursor-pointer"
            >
              30-Tage-Plan
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
