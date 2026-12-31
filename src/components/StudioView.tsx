import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Loader2,
  BookmarkPlus,
  Trash2,
  AlertCircle,
} from 'lucide-react';
import { NICHE_FORMATS } from '../data/strategyData';
import type {
  HookAuditResult,
  NicheFormat,
  StudioProductionPack,
} from '../types/strategy';
import {
  formatStudioPackAsText,
  validateAuditInput,
  validateStudioInput,
} from '../utils/strategyMath';

interface StudioViewProps {
  preselectedNiche: NicheFormat | null;
  savedPacks: StudioProductionPack[];
  onSavePack: (pack: StudioProductionPack) => void;
  onDeletePack: (id: string) => void;
  onAddPackToPlan: (pack: StudioProductionPack) => void;
}

type StudioSubTab = 'generate' | 'audit';

const TONE_OPTIONS = [
  'Analytisch & ruhig-autoritär (DACH-Favorit)',
  'Spannend & dokumentarisch (True Crime / History)',
  'Trocken-ironisch & absurd (Vlog / Satire)',
  'Hypnotisch & sensorisch (ASMR / Loop)',
  'Direkt & alltagsnah (Finanzen / Recht / Tipps)',
];

export function StudioView({
  preselectedNiche,
  savedPacks,
  onSavePack,
  onDeletePack,
  onAddPackToPlan,
}: StudioViewProps) {
  const [subTab, setSubTab] = useState<StudioSubTab>('generate');

  // Generate form state
  const [nicheId, setNicheId] = useState<string>(
    preselectedNiche?.id ?? NICHE_FORMATS[3].id
  );
  const [topic, setTopic] = useState<string>(
    preselectedNiche
      ? `Erste Episode für ${preselectedNiche.title}`
      : '3 Sätze im Berufsalltag, die passive Manipulation verraten'
  );
  const [market, setMarket] = useState<'DACH (Deutsch)' | 'Global (Englisch)'>(
    preselectedNiche?.region === 'Global' ? 'Global (Englisch)' : 'DACH (Deutsch)'
  );
  const [durationSeconds, setDurationSeconds] = useState<number>(
    preselectedNiche?.targetSeconds ?? 66
  );
  const [styleTone, setStyleTone] = useState<string>(TONE_OPTIONS[0]);
  const [includeLoop, setIncludeLoop] = useState<boolean>(true);

  const [isGenerating, setIsGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [currentPack, setCurrentPack] = useState<StudioProductionPack | null>(
    savedPacks[0] ?? null
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [planNotice, setPlanNotice] = useState<string | null>(null);

  // Audit form state
  const [auditHook, setAuditHook] = useState('');
  const [auditScript, setAuditScript] = useState('');
  const [auditDuration, setAuditDuration] = useState(65);
  const [isAuditing, setIsAuditing] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditResult, setAuditResult] = useState<HookAuditResult | null>(null);

  useEffect(() => {
    if (preselectedNiche) {
      setSubTab('generate');
      setNicheId(preselectedNiche.id);
      setDurationSeconds(preselectedNiche.targetSeconds);
      setMarket(
        preselectedNiche.region === 'Global' ? 'Global (Englisch)' : 'DACH (Deutsch)'
      );
      setTopic(`Konkretes Konzept für ${preselectedNiche.title}`);
      setGenError(null);
    }
  }, [preselectedNiche]);

  const selectedNiche =
    NICHE_FORMATS.find((n) => n.id === nicheId) ?? NICHE_FORMATS[0];

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setCopiedId(null);
    }
  };

  const handleDownloadPack = (pack: StudioProductionPack) => {
    const content = formatStudioPackAsText(pack);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pack.title.toLowerCase().replace(/[^a-z0-9äöüß]+/gi, '-').slice(0, 48)}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validateStudioInput(topic, durationSeconds);
    if (validationErr) {
      setGenError(validationErr);
      return;
    }

    setGenError(null);
    setPlanNotice(null);
    setIsGenerating(true);

    try {
      const response = await fetch('/api/studio/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nicheId,
          nicheTitle: selectedNiche.title,
          topic: topic.trim(),
          market,
          durationSeconds,
          styleTone,
          includeLoop,
        }),
      });
      const data = (await response.json()) as {
        pack?: StudioProductionPack;
        error?: string;
      };
      if (!response.ok || !data.pack) {
        setGenError(data.error || 'Es konnte kein Produktionspaket erstellt werden.');
        return;
      }
      setCurrentPack(data.pack);
      onSavePack(data.pack);
    } catch {
      setGenError(
        'Verbindung zum Server fehlgeschlagen. Bitte prüfe deine Netzwerkverbindung und versuche es erneut.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validateAuditInput(auditHook, auditScript);
    if (validationErr) {
      setAuditError(validationErr);
      return;
    }

    setAuditError(null);
    setIsAuditing(true);

    try {
      const response = await fetch('/api/studio/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hookText: auditHook.trim(),
          scriptText: auditScript.trim(),
          nicheTitle: selectedNiche.title,
          durationSeconds: auditDuration,
        }),
      });
      const data = (await response.json()) as {
        audit?: HookAuditResult;
        error?: string;
      };
      if (!response.ok || !data.audit) {
        setAuditError(data.error || 'Die Skript-Prüfung ist fehlgeschlagen.');
        return;
      }
      setAuditResult(data.audit);
    } catch {
      setAuditError('Verbindung zum Server fehlgeschlagen.');
    } finally {
      setIsAuditing(false);
    }
  };

  const handleAddToPlan = (pack: StudioProductionPack) => {
    onAddPackToPlan(pack);
    setPlanNotice(`"${pack.title}" wurde in den nächsten offenen Tag deines 30-Tage-Plans eingetragen.`);
    window.setTimeout(() => setPlanNotice(null), 4000);
  };

  return (
    <div className="max-w-[1280px] mx-auto px-5 md:px-10 py-10 md:py-14">
      <div className="pb-8 border-b border-[#E2E2DE] flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div>
          <p className="text-[12px] font-medium text-[#5F5F5B] mb-2.5">
            KI-Produktions-Studio · Live-Generierung
          </p>
          <h1 className="font-serif text-[clamp(2rem,3.6vw,3.1rem)] font-medium leading-[1.08] text-[#111110]">
            Drehfertige Pakete &amp; Retention-Check
          </h1>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#EAEAE6] rounded-sm shrink-0">
          <button
            type="button"
            onClick={() => setSubTab('generate')}
            className={`px-4 py-2 text-[13px] font-medium rounded-sm cursor-pointer whitespace-nowrap min-h-[38px] ${
              subTab === 'generate'
                ? 'bg-white text-[#111110] shadow-xs'
                : 'text-[#5F5F5B] hover:text-[#111110]'
            }`}
          >
            Produktionspaket erstellen
          </button>
          <button
            type="button"
            onClick={() => setSubTab('audit')}
            className={`px-4 py-2 text-[13px] font-medium rounded-sm cursor-pointer whitespace-nowrap min-h-[38px] ${
              subTab === 'audit'
                ? 'bg-white text-[#111110] shadow-xs'
                : 'text-[#5F5F5B] hover:text-[#111110]'
            }`}
          >
            Hook &amp; Skript prüfen
          </button>
        </div>
      </div>

      {subTab === 'generate' ? (
        <div className="mt-10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          <div className="lg:col-span-4 space-y-6">
            <form
              onSubmit={handleGenerate}
              noValidate
              className="bg-white border border-[#E2E2DE] p-6 space-y-5"
            >
              <div>
                <label
                  htmlFor="studio-niche"
                  className="block text-[13px] font-medium text-[#111110] mb-1.5"
                >
                  Nische / Format
                </label>
                <select
                  id="studio-niche"
                  value={nicheId}
                  onChange={(e) => {
                    const next = NICHE_FORMATS.find((n) => n.id === e.target.value);
                    setNicheId(e.target.value);
                    if (next) setDurationSeconds(next.targetSeconds);
                  }}
                  className="w-full px-3 py-2.5 text-[14px] bg-white border border-[#D4D4CE] rounded-sm text-[#111110] min-h-[42px]"
                >
                  {NICHE_FORMATS.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="studio-topic"
                  className="block text-[13px] font-medium text-[#111110] mb-1.5"
                >
                  Konkretes Thema oder Videoidee
                </label>
                <textarea
                  id="studio-topic"
                  rows={3}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="z. B. 3 Klauseln im deutschen Mietvertrag, die fast jeder übersieht"
                  className="w-full px-3 py-2.5 text-[14px] bg-white border border-[#D4D4CE] rounded-sm text-[#111110] placeholder:text-[#787873] leading-[1.5]"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="studio-market"
                    className="block text-[13px] font-medium text-[#111110] mb-1.5"
                  >
                    Markt &amp; Skript
                  </label>
                  <select
                    id="studio-market"
                    value={market}
                    onChange={(e) =>
                      setMarket(e.target.value as 'DACH (Deutsch)' | 'Global (Englisch)')
                    }
                    className="w-full px-2.5 py-2.5 text-[13px] bg-white border border-[#D4D4CE] rounded-sm text-[#111110] min-h-[42px]"
                  >
                    <option value="DACH (Deutsch)">DACH (Deutsch)</option>
                    <option value="Global (Englisch)">Global (Englisch)</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="studio-duration"
                    className="block text-[13px] font-medium text-[#111110] mb-1.5"
                  >
                    Ziel-Länge (Sek.)
                  </label>
                  <input
                    id="studio-duration"
                    type="number"
                    min={12}
                    max={180}
                    value={durationSeconds}
                    onChange={(e) => setDurationSeconds(Number(e.target.value))}
                    className="w-full px-3 py-2.5 text-[14px] font-mono tabular-nums bg-white border border-[#D4D4CE] rounded-sm text-[#111110] min-h-[42px]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="studio-tone"
                  className="block text-[13px] font-medium text-[#111110] mb-1.5"
                >
                  Stimme &amp; Tonalität
                </label>
                <select
                  id="studio-tone"
                  value={styleTone}
                  onChange={(e) => setStyleTone(e.target.value)}
                  className="w-full px-3 py-2.5 text-[13.5px] bg-white border border-[#D4D4CE] rounded-sm text-[#111110] min-h-[42px]"
                >
                  {TONE_OPTIONS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-start gap-2.5 text-[13.5px] text-[#454542] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeLoop}
                  onChange={(e) => setIncludeLoop(e.target.checked)}
                  className="mt-1 accent-[#1B3F8B]"
                />
                <span>
                  Nahtlosen Loop-Übergang einbauen (letzter Satz führt direkt in Sekunde 0)
                </span>
              </label>

              {genError && (
                <div
                  role="alert"
                  className="p-3 bg-[#FAF4F4] border border-[#E8D2D2] text-[13px] text-[#7A1D20] flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{genError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isGenerating}
                className="w-full py-3 px-4 bg-[#1B3F8B] hover:bg-[#14306C] disabled:opacity-60 text-white text-[14px] font-medium rounded-sm cursor-pointer transition-colors min-h-[44px] inline-flex items-center justify-center gap-2"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    Paket wird erstellt...
                  </>
                ) : (
                  'Komplettpaket generieren'
                )}
              </button>
            </form>

            {savedPacks.length > 0 && (
              <div className="bg-white border border-[#E2E2DE] p-5">
                <h2 className="text-[12px] font-semibold text-[#5F5F5B] pb-3 border-b border-[#E2E2DE]">
                  Gespeicherte Entwürfe ({savedPacks.length})
                </h2>
                <ul className="divide-y divide-[#E2E2DE]">
                  {savedPacks.map((pack) => (
                    <li
                      key={pack.id}
                      className="py-3 flex items-start justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => setCurrentPack(pack)}
                        className="text-left cursor-pointer group min-w-0"
                      >
                        <div
                          className={`text-[13.5px] font-medium truncate ${
                            currentPack?.id === pack.id
                              ? 'text-[#1B3F8B]'
                              : 'text-[#111110] group-hover:text-[#1B3F8B]'
                          }`}
                        >
                          {pack.title}
                        </div>
                        <div className="text-[12px] text-[#5F5F5B] mt-0.5">
                          {pack.durationSeconds}s · {pack.market}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onDeletePack(pack.id);
                          if (currentPack?.id === pack.id) {
                            setCurrentPack(savedPacks.find((p) => p.id !== pack.id) ?? null);
                          }
                        }}
                        aria-label={`Entwurf "${pack.title}" löschen`}
                        className="p-1.5 text-[#787873] hover:text-[#9B2226] cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="lg:col-span-8">
            {isGenerating ? (
              <div className="bg-white border border-[#E2E2DE] p-12 text-center">
                <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#1B3F8B] mb-3" />
                <p className="font-serif text-[21px] text-[#111110]">
                  Hooks, Szenen-Prompts &amp; Schnittplan werden ausgearbeitet...
                </p>
                <p className="mt-2 text-[14px] text-[#5F5F5B]">
                  Dies dauert in der Regel wenige Sekunden.
                </p>
              </div>
            ) : !currentPack ? (
              <div className="bg-white border border-[#E2E2DE] p-10 md:p-14">
                <h2 className="font-serif text-[25px] font-medium text-[#111110]">
                  Dein komplettes Regie- und Prompt-Buch auf einen Klick
                </h2>
                <p className="mt-3 text-[15px] leading-[1.68] text-[#454542] max-w-[58ch]">
                  Wähle links eine Nische, gib dein Thema ein und erhalte ein sofort
                  produktionsbereites TikTok-Paket:
                </p>
                <ul className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-4 text-[14px] text-[#2F2F2C]">
                  <li className="py-3 border-t border-[#E2E2DE]">
                    5 getestete Hook-Varianten für die ersten 0–3 Sekunden
                  </li>
                  <li className="py-3 border-t border-[#E2E2DE]">
                    Vollständiges Voiceover-Skript mit Sprech-Regie
                  </li>
                  <li className="py-3 border-t border-[#E2E2DE]">
                    Englische Copy-Paste-Prompts (9:16) für jede einzelne Szene
                  </li>
                  <li className="py-3 border-t border-[#E2E2DE]">
                    Caption, TikTok-SEO-Keywords &amp; EU-AI-Act-Checkliste
                  </li>
                </ul>
              </div>
            ) : (
              <div className="bg-white border border-[#E2E2DE] p-6 md:p-8 space-y-9">
                <div className="pb-6 border-b border-[#E2E2DE] flex flex-col md:flex-row md:items-start justify-between gap-4">
                  <div>
                    <div className="text-[12px] text-[#5F5F5B]">
                      {currentPack.nicheTitle} · {currentPack.market} ·{' '}
                      <span className="font-mono tabular-nums">
                        {currentPack.durationSeconds}s
                      </span>
                    </div>
                    <h2 className="mt-1 font-serif text-[28px] font-medium leading-tight text-[#111110]">
                      {currentPack.title}
                    </h2>
                    <p className="mt-2.5 text-[14.5px] leading-[1.6] text-[#454542] max-w-[60ch]">
                      {currentPack.strategicAngle}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleAddToPlan(currentPack)}
                      className="px-3.5 py-2 text-[12.5px] font-medium bg-[#1B3F8B] hover:bg-[#14306C] text-white rounded-sm cursor-pointer inline-flex items-center gap-1.5 min-h-[38px] whitespace-nowrap"
                    >
                      <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
                      In 30-Tage-Plan
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadPack(currentPack)}
                      className="px-3.5 py-2 text-[12.5px] font-medium bg-white border border-[#D4D4CE] hover:bg-[#EFEFED] text-[#111110] rounded-sm cursor-pointer inline-flex items-center gap-1.5 min-h-[38px] whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      Export (.txt)
                    </button>
                  </div>
                </div>

                {planNotice && (
                  <div className="p-3 bg-[#EDF2FA] border border-[#C6D5EE] text-[13px] text-[#14306C]">
                    {planNotice}
                  </div>
                )}

                <section className="space-y-4">
                  <h3 className="font-serif text-[20px] font-medium text-[#111110]">
                    1. Fünf Hook-Varianten (0–3 Sekunden)
                  </h3>
                  <div className="divide-y divide-[#E2E2DE] border-y border-[#E2E2DE]">
                    {currentPack.hooks.map((hook, idx) => (
                      <div key={`${hook.type}-${idx}`} className="py-4 space-y-1.5">
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-[12px] font-semibold text-[#1B3F8B]">
                            Variante {idx + 1} · {hook.type}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(`hook-${idx}`, hook.spoken)}
                            className="inline-flex items-center gap-1 text-[12px] text-[#5F5F5B] hover:text-[#111110] cursor-pointer"
                          >
                            {copiedId === `hook-${idx}` ? (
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
                        <p className="text-[15px] font-medium text-[#111110]">
                          „{hook.spoken}“
                        </p>
                        <p className="text-[13px] text-[#454542]">
                          <span className="font-medium text-[#111110]">On-Screen:</span>{' '}
                          {hook.onScreenText} ·{' '}
                          <span className="font-medium text-[#111110]">Bild:</span>{' '}
                          {hook.visualAction}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="font-serif text-[20px] font-medium text-[#111110]">
                      2. Vollständiges Voiceover-Skript
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy('vo-full', currentPack.fullVoiceoverScript)
                      }
                      className="inline-flex items-center gap-1 text-[12.5px] text-[#1B3F8B] hover:underline cursor-pointer"
                    >
                      {copiedId === 'vo-full' ? (
                        <>
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          Kopiert
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          Skript kopieren
                        </>
                      )}
                    </button>
                  </div>
                  <div className="p-5 bg-[#F6F6F4] border border-[#E2E2DE] text-[15px] leading-[1.72] text-[#1E1E1C] whitespace-pre-wrap">
                    {currentPack.fullVoiceoverScript}
                  </div>
                  <p className="text-[13px] text-[#5F5F5B]">
                    <span className="font-semibold text-[#111110]">Sprech-Regie:</span>{' '}
                    {currentPack.voiceDirection}
                  </p>
                </section>

                <section className="space-y-4">
                  <h3 className="font-serif text-[20px] font-medium text-[#111110]">
                    3. Szenenplan &amp; KI-Prompts (9:16 Copy-Paste)
                  </h3>
                  <div className="divide-y divide-[#E2E2DE] border-y border-[#E2E2DE]">
                    {currentPack.scenes.map((scene, idx) => (
                      <div key={`${scene.timeRange}-${idx}`} className="py-6 space-y-3">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h4 className="font-medium text-[15px] text-[#111110]">
                            <span className="font-mono tabular-nums text-[#1B3F8B] mr-2">
                              {scene.timeRange}
                            </span>
                            {scene.beatLabel}
                          </h4>
                          <span className="text-[12px] text-[#5F5F5B]">
                            Text: {scene.onScreenText}
                          </span>
                        </div>
                        <p className="text-[14.5px] leading-[1.6] text-[#2F2F2C]">
                          {scene.voiceoverLine}
                        </p>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                          <div>
                            <div className="flex items-center justify-between text-[11.5px] font-semibold text-[#5F5F5B] mb-1">
                              <span>Bild-Prompt (EN)</span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleCopy(`vis-${idx}`, scene.visualPrompt)
                                }
                                className="text-[#1B3F8B] hover:underline cursor-pointer"
                              >
                                {copiedId === `vis-${idx}` ? 'Kopiert' : 'Kopieren'}
                              </button>
                            </div>
                            <pre className="p-3 bg-[#F6F6F4] border border-[#E2E2DE] text-[11.5px] font-mono leading-[1.55] text-[#2F2F2C] whitespace-pre-wrap">
                              {scene.visualPrompt}
                            </pre>
                          </div>

                          <div>
                            <div className="flex items-center justify-between text-[11.5px] font-semibold text-[#5F5F5B] mb-1">
                              <span>Video-Motion-Prompt (EN)</span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleCopy(`mot-${idx}`, scene.motionPrompt)
                                }
                                className="text-[#1B3F8B] hover:underline cursor-pointer"
                              >
                                {copiedId === `mot-${idx}` ? 'Kopiert' : 'Kopieren'}
                              </button>
                            </div>
                            <pre className="p-3 bg-[#F6F6F4] border border-[#E2E2DE] text-[11.5px] font-mono leading-[1.55] text-[#2F2F2C] whitespace-pre-wrap">
                              {scene.motionPrompt}
                            </pre>
                          </div>
                        </div>

                        <p className="text-[12.5px] text-[#5F5F5B]">
                          <span className="font-semibold text-[#111110]">Schnitt &amp; SFX:</span>{' '}
                          {scene.sfxAndCut}
                        </p>
                      </div>
                    ))}
                  </div>
                  <p className="text-[13.5px] text-[#454542]">
                    <span className="font-semibold text-[#111110]">Loop-Übergang:</span>{' '}
                    {currentPack.loopTransitionTip}
                  </p>
                </section>

                <section className="grid grid-cols-1 md:grid-cols-2 gap-8 pt-4 border-t border-[#E2E2DE]">
                  <div className="space-y-3">
                    <h3 className="font-serif text-[19px] font-medium text-[#111110]">
                      4. Caption &amp; TikTok-SEO
                    </h3>
                    <p className="text-[14px] leading-[1.6] text-[#2F2F2C]">
                      {currentPack.caption}
                    </p>
                    <p className="text-[12.5px] text-[#5F5F5B]">
                      <span className="font-semibold text-[#111110]">Keywords:</span>{' '}
                      {currentPack.seoKeywords.join(', ')}
                    </p>
                    <p className="text-[12.5px] font-mono text-[#1B3F8B]">
                      {currentPack.hashtags.join(' ')}
                    </p>
                    <p className="text-[12.5px] text-[#5F5F5B]">
                      {currentPack.bestPostingNotes}
                    </p>
                  </div>

                  <div className="space-y-3">
                    <h3 className="font-serif text-[19px] font-medium text-[#111110]">
                      5. Upload- &amp; KI-Compliance
                    </h3>
                    <ul className="space-y-2 text-[13.5px] text-[#2F2F2C]">
                      {currentPack.complianceChecklist.map((item) => (
                        <li key={item} className="pl-4 relative leading-[1.5]">
                          <span
                            aria-hidden="true"
                            className="absolute left-0 top-[0.55rem] w-1.5 h-1.5 rounded-full bg-[#1B3F8B]"
                          />
                          {item}
                        </li>
                      ))}
                    </ul>
                  </div>
                </section>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          <form
            onSubmit={handleAudit}
            noValidate
            className="lg:col-span-5 bg-white border border-[#E2E2DE] p-6 space-y-5"
          >
            <h2 className="font-serif text-[22px] font-medium text-[#111110]">
              Hook &amp; Skript auf AI-Slop testen
            </h2>
            <p className="text-[13.5px] leading-[1.6] text-[#5F5F5B]">
              Prüfe deinen eigenen Entwurf vor dem Rendern. Die KI erkennt
              typische Floskeln, langsame Einstiege und fehlende Spannungsbögen.
            </p>

            <div>
              <label
                htmlFor="audit-hook"
                className="block text-[13px] font-medium text-[#111110] mb-1.5"
              >
                Dein Hook (erste 3 Sekunden)
              </label>
              <input
                id="audit-hook"
                type="text"
                value={auditHook}
                onChange={(e) => setAuditHook(e.target.value)}
                placeholder="z. B. Hallo Leute, heute zeige ich euch 3 psychologische Fakten..."
                className="w-full px-3 py-2.5 text-[14px] bg-white border border-[#D4D4CE] rounded-sm text-[#111110] min-h-[42px]"
              />
            </div>

            <div>
              <label
                htmlFor="audit-script"
                className="block text-[13px] font-medium text-[#111110] mb-1.5"
              >
                Komplettes Skript oder Zusammenfassung
              </label>
              <textarea
                id="audit-script"
                rows={7}
                value={auditScript}
                onChange={(e) => setAuditScript(e.target.value)}
                placeholder="Füge hier deinen gesamten Voiceover-Text ein..."
                className="w-full px-3 py-2.5 text-[14px] bg-white border border-[#D4D4CE] rounded-sm text-[#111110] leading-[1.55]"
              />
            </div>

            <div>
              <label
                htmlFor="audit-duration"
                className="block text-[13px] font-medium text-[#111110] mb-1.5"
              >
                Geplante Länge (Sek.)
              </label>
              <input
                id="audit-duration"
                type="number"
                min={10}
                max={180}
                value={auditDuration}
                onChange={(e) => setAuditDuration(Number(e.target.value))}
                className="w-full px-3 py-2.5 text-[14px] font-mono tabular-nums bg-white border border-[#D4D4CE] rounded-sm text-[#111110] min-h-[42px]"
              />
            </div>

            {auditError && (
              <div
                role="alert"
                className="p-3 bg-[#FAF4F4] border border-[#E8D2D2] text-[13px] text-[#7A1D20]"
              >
                {auditError}
              </div>
            )}

            <button
              type="submit"
              disabled={isAuditing}
              className="w-full py-3 px-4 bg-[#1B3F8B] hover:bg-[#14306C] disabled:opacity-60 text-white text-[14px] font-medium rounded-sm cursor-pointer min-h-[44px] inline-flex items-center justify-center gap-2"
            >
              {isAuditing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  Skript wird geprüft...
                </>
              ) : (
                'Retention-Audit starten'
              )}
            </button>
          </form>

          <div className="lg:col-span-7">
            {!auditResult ? (
              <div className="bg-white border border-[#E2E2DE] p-10 text-[#5F5F5B] text-[15px] leading-[1.65]">
                Starte links ein Audit, um eine ehrliche Risikoeinschätzung,
                AI-Slop-Warnungen und 3 umgeschriebene Hook-Alternativen zu
                erhalten.
              </div>
            ) : (
              <div className="bg-white border border-[#E2E2DE] p-6 md:p-8 space-y-7">
                <div className="pb-5 border-b border-[#E2E2DE]">
                  <div className="text-[12px] text-[#5F5F5B]">
                    Abbruch-Risiko:{' '}
                    <span
                      className={`font-semibold ${
                        auditResult.retentionRiskLevel === 'Hoch'
                          ? 'text-[#9B2226]'
                          : auditResult.retentionRiskLevel === 'Mittel'
                          ? 'text-[#8A5200]'
                          : 'text-[#14532D]'
                      }`}
                    >
                      {auditResult.retentionRiskLevel}
                    </span>
                  </div>
                  <h3 className="mt-1 font-serif text-[25px] font-medium text-[#111110]">
                    {auditResult.verdict}
                  </h3>
                </div>

                {auditResult.aiSlopWarnings.length > 0 && (
                  <div>
                    <h4 className="text-[13px] font-semibold text-[#9B2226] mb-2">
                      Erkannte KI-Floskeln / Abbruch-Trigger
                    </h4>
                    <ul className="space-y-1.5 text-[14px] text-[#2F2F2C]">
                      {auditResult.aiSlopWarnings.map((w) => (
                        <li key={w}>— {w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <h4 className="text-[13px] font-semibold text-[#111110] mb-2">
                      Stärken
                    </h4>
                    <ul className="space-y-1.5 text-[13.5px] text-[#454542]">
                      {auditResult.strengths.map((s) => (
                        <li key={s}>— {s}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h4 className="text-[13px] font-semibold text-[#111110] mb-2">
                      Konkrete Verbesserungen
                    </h4>
                    <ul className="space-y-1.5 text-[13.5px] text-[#454542]">
                      {auditResult.improvements.map((imp) => (
                        <li key={imp}>— {imp}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="pt-4 border-t border-[#E2E2DE] space-y-3">
                  <h4 className="font-serif text-[19px] font-medium text-[#111110]">
                    3 stärkere Hook-Alternativen
                  </h4>
                  <div className="divide-y divide-[#E2E2DE] border-y border-[#E2E2DE]">
                    {auditResult.rewrittenHooks.map((h, i) => (
                      <div key={`${h.angle}-${i}`} className="py-4 space-y-1">
                        <div className="text-[12px] font-semibold text-[#1B3F8B]">
                          {h.angle}
                        </div>
                        <p className="text-[15px] font-medium text-[#111110]">
                          „{h.text}“
                        </p>
                        <p className="text-[13px] text-[#5F5F5B]">{h.reason}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <p className="text-[13.5px] text-[#454542]">
                  <span className="font-semibold text-[#111110]">Schnitt-Empfehlung:</span>{' '}
                  {auditResult.pacingAdvice}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
