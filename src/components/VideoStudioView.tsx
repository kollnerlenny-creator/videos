import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Film,
  Music,
  Play,
  ShieldCheck,
  Sliders,
  Sparkles,
} from 'lucide-react';
import {
  JANUARY_EPISODES_1_14,
  JANUARY_SCALE_PLAN_15_31,
  JANUARY_STRATEGY_SUMMARY,
} from '../data/januaryEpisodes';
import type {
  JanuaryEpisode,
  PovEnvironment,
  PovMusicMood,
  PovPayoffType,
  PovSceneType,
  PovSubFormat,
} from '../types/videoStudio';
import { renderEpisodeWavBytes } from '../utils/audioSynth';
import { formatEpisodeCaptionPack } from '../utils/januaryMath';
import { LivePovCanvas } from './LivePovCanvas';

type StudioSection = 'library' | 'editor' | 'strategy' | 'account';

const PROFILE_AVATAR_URL = '/src/assets/images/tiktok_pov_avatar_1798724722466.jpg';

const PROFILE_BIO_OPTIONS = [
  {
    id: 'bio-en-main',
    label: 'Global / Englisch (Empfohlen · max. RPM)',
    text: "Don't look down 😳👇 Daily 3D POV simulations (AI-generated)",
  },
  {
    id: 'bio-en-challenge',
    label: 'Global / Challenge-Hook',
    text: 'How high before you let go? 👀 Daily 3D POV drops (AI)',
  },
  {
    id: 'bio-de',
    label: 'Deutsch / DACH',
    text: 'Nicht nach unten schauen 😳👇 Tägliche 3D POV-Drops (KI)',
  },
];

// Episodes freshly pre-rendered as 64s Three.js 3D WebGL H.264/AAC MP4 files (English HUD)
const PRE_RENDERED_3D_DAYS = new Set<number>([1, 2, 3, 7, 8]);

const SUB_FORMATS: Array<'Alle' | PovSubFormat> = [
  'Alle',
  'Höher',
  'Steiler',
  'Schneller',
  'Endlos',
];

const SCENE_OPTIONS: Array<{ value: PovSceneType; label: string }> = [
  { value: 'swing', label: 'Schaukel (Ketten & Sneaker)' },
  { value: 'slide', label: 'Wasserrutsche (Griffbügel)' },
  { value: 'drop', label: 'Sprungturm (Kante)' },
  { value: 'escalator', label: 'Endlose Rolltreppe' },
  { value: 'zipline', label: 'Seilbahn (Funkenrolle)' },
  { value: 'elevator', label: 'Glasaufzug-Schacht' },
  { value: 'coaster', label: 'Achterbahn-Drop' },
  { value: 'trampoline', label: 'Riesen-Trampolin' },
  { value: 'tunnel', label: 'Neon-Tunnel-Rutsche' },
  { value: 'ski', label: 'Skisprung-Schanze' },
  { value: 'bridge', label: 'Hängebrücke im Sturm' },
  { value: 'bungee', label: 'Bungee-Sprung' },
  { value: 'ice_slide', label: 'Eis-Rutsche' },
  { value: 'pendulum', label: 'Riesen-Pendel' },
];

const ENV_OPTIONS: Array<{ value: PovEnvironment; label: string }> = [
  { value: 'city', label: 'Großstadt-Skyline' },
  { value: 'ocean', label: 'Tropisches Meer' },
  { value: 'magma', label: 'Lavakrater' },
  { value: 'neon', label: 'Neon-Nacht' },
  { value: 'alpine', label: 'Alpen-Gipfel' },
  { value: 'canyon', label: 'Roter Canyon' },
  { value: 'ice', label: 'Polarlicht & Eis' },
  { value: 'space', label: 'Weltraum / Erdkrümmung' },
  { value: 'park', label: 'Stadtpark' },
  { value: 'shaft', label: 'Hochhaus-Schacht' },
];

const MOOD_OPTIONS: Array<{ value: PovMusicMood; label: string }> = [
  { value: 'tension', label: 'Spannung (Moll)' },
  { value: 'euphoric', label: 'Euphorisch (Dur)' },
  { value: 'dark', label: 'Düster / Bass' },
  { value: 'arctic', label: 'Arktisch / Kristall' },
  { value: 'cosmic', label: 'Weltall / Drone' },
  { value: 'storm', label: 'Sturm / Alarm' },
];

const PAYOFF_OPTIONS: Array<{ value: PovPayoffType; label: string }> = [
  { value: 'splash', label: 'Wasser-Splash' },
  { value: 'whoosh', label: 'Sturzflug-Whoosh' },
  { value: 'boom', label: 'Tiefer Bass-Boom' },
  { value: 'spark', label: 'Funkenflug' },
  { value: 'ice_burst', label: 'Eis-Splitter' },
  { value: 'cosmic', label: 'Weltall-Echo' },
];

export function VideoStudioView() {
  const [section, setSection] = useState<StudioSection>('library');
  const [formatFilter, setFormatFilter] = useState<'Alle' | PovSubFormat>('Alle');
  const [selectedId, setSelectedId] = useState<string>(JANUARY_EPISODES_1_14[0].id);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [playerMode, setPlayerMode] = useState<'mp4' | 'live'>('mp4');
  const [downloadingDay, setDownloadingDay] = useState<number | null>(null);
  const [downloadStatus, setDownloadStatus] = useState<string | null>(null);

  const [draftEpisode, setDraftEpisode] = useState<JanuaryEpisode>(
    JANUARY_EPISODES_1_14[0]
  );

  const selectedEpisode = useMemo(
    () =>
      JANUARY_EPISODES_1_14.find((ep) => ep.id === selectedId) ??
      JANUARY_EPISODES_1_14[0],
    [selectedId]
  );

  const filteredEpisodes = useMemo(() => {
    if (formatFilter === 'Alle') return JANUARY_EPISODES_1_14;
    return JANUARY_EPISODES_1_14.filter((ep) => ep.subFormat === formatFilter);
  }, [formatFilter]);

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleCopyCaption = async (ep: JanuaryEpisode) => {
    await handleCopyText(ep.id, formatEpisodeCaptionPack(ep));
  };

  const handleDownloadAvatar = async () => {
    try {
      const resp = await fetch(PROFILE_AVATAR_URL, { cache: 'no-store' });
      if (!resp.ok) throw new Error('Bild konnte nicht geladen werden.');
      const blob = await resp.blob();
      triggerBlobDownload(blob, 'tiktok-pov-profilbild.jpg');
    } catch {
      // Fallback: open direct link if fetch fails
      const a = document.createElement('a');
      a.href = PROFILE_AVATAR_URL;
      a.download = 'tiktok-pov-profilbild.jpg';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  };

  const hasValidMp4Header = async (blob: Blob): Promise<boolean> => {
    if (blob.size < 40_000) return false;
    const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    const boxType = String.fromCharCode(head[4], head[5], head[6], head[7]);
    return boxType === 'ftyp';
  };

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    // Keep object URL alive long enough for large downloads to finish writing to disk
    window.setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 60_000);
  };

  const fetchMp4ViaRanges = async (url: string, dayLabel: string): Promise<Blob> => {
    const probe = await fetch(url, {
      headers: { Range: 'bytes=0-0' },
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (probe.status !== 206 && probe.status !== 200) {
      throw new Error(`Server meldete HTTP ${probe.status}.`);
    }
    const contentRange = probe.headers.get('content-range') ?? '';
    const match = contentRange.match(/\/(\d+)$/);
    const totalBytes = match ? Number(match[1]) : Number(probe.headers.get('content-length') ?? '0');
    if (!Number.isFinite(totalBytes) || totalBytes < 40_000) {
      throw new Error('Dateigröße konnte nicht ermittelt werden.');
    }
    const chunkSize = 6 * 1024 * 1024; // 6 MiB stays well below proxy response limits
    const parts: Blob[] = [];
    for (let start = 0; start < totalBytes; start += chunkSize) {
      const end = Math.min(totalBytes - 1, start + chunkSize - 1);
      const pct = Math.round(((end + 1) / totalBytes) * 100);
      setDownloadStatus(`Lade MP4 für Tag ${dayLabel} (${pct}%) ...`);
      const r = await fetch(url, {
        headers: { Range: `bytes=${start}-${end}` },
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (r.status !== 206 && !(start === 0 && end === totalBytes - 1 && r.status === 200)) {
        throw new Error(`Server meldete HTTP ${r.status}.`);
      }
      const ct = (r.headers.get('content-type') ?? '').toLowerCase();
      if (ct.includes('text/html')) {
        throw new Error('Proxy hat die Videodatei durch HTML ersetzt.');
      }
      const chunk = await r.blob();
      const expected = end - start + 1;
      if (chunk.size !== expected) {
        throw new Error(`Unvollständiges Teilstück (${chunk.size} statt ${expected} Bytes).`);
      }
      parts.push(chunk);
    }
    const assembled = new Blob(parts, { type: 'video/mp4' });
    if (assembled.size !== totalBytes) {
      throw new Error(`Download war unvollständig (${assembled.size} statt ${totalBytes} Bytes).`);
    }
    return assembled;
  };

  const handleDownloadMp4 = async (ep: JanuaryEpisode) => {
    if (downloadingDay !== null) return;
    const dayLabel = String(ep.day).padStart(2, '0');
    const tag = `tag-${dayLabel}`;
    const filename = `${tag}-${ep.id}-3d-64s.mp4`;
    setDownloadingDay(ep.day);
    setDownloadStatus(`Lade geprüfte MP4 für Tag ${dayLabel} ...`);
    try {
      const candidates = [`/api/video/download/${ep.day}`, ep.videoUrl];
      let verifiedBlob: Blob | null = null;
      let lastError = 'Download fehlgeschlagen.';
      for (const candidateUrl of candidates) {
        try {
          // Use Range-chunked download first so large MP4s never hit Cloud Run's 32 MiB response limit
          const rawBlob = await fetchMp4ViaRanges(candidateUrl, dayLabel);
          if (!(await hasValidMp4Header(rawBlob))) {
            lastError = 'Die empfangene Datei hat keinen gültigen MP4-Header.';
            continue;
          }
          verifiedBlob = rawBlob;
          break;
        } catch (rangeErr) {
          lastError = rangeErr instanceof Error ? rangeErr.message : 'Netzwerkfehler beim Laden.';
          // Fallback to single GET if Range is unsupported
          try {
            const resp = await fetch(candidateUrl, {
              cache: 'no-store',
              credentials: 'same-origin',
            });
            if (!resp.ok) {
              lastError = `Server meldete HTTP ${resp.status}.`;
              continue;
            }
            const ct = (resp.headers.get('content-type') ?? '').toLowerCase();
            if (ct.includes('text/html')) {
              lastError = 'Anmeldung oder Proxy hat die Videodatei durch HTML ersetzt.';
              continue;
            }
            const expectedLen = Number(resp.headers.get('content-length') ?? '0');
            const rawBlob = await resp.blob();
            if (expectedLen > 0 && rawBlob.size !== expectedLen) {
              lastError = `Download war unvollständig (${rawBlob.size} statt ${expectedLen} Bytes).`;
              continue;
            }
            if (!(await hasValidMp4Header(rawBlob))) {
              lastError = 'Die empfangene Datei hat keinen gültigen MP4-Header.';
              continue;
            }
            verifiedBlob = rawBlob.type === 'video/mp4'
              ? rawBlob
              : new Blob([rawBlob], { type: 'video/mp4' });
            break;
          } catch (err) {
            lastError = err instanceof Error ? err.message : 'Netzwerkfehler beim Laden.';
          }
        }
      }
      if (!verifiedBlob) {
        setDownloadStatus(`${lastError} Bitte erneut versuchen.`);
        return;
      }
      triggerBlobDownload(verifiedBlob, filename);
      setDownloadStatus(
        `Geprüfte MP4 gestartet: ${filename} (${(verifiedBlob.size / (1024 * 1024)).toFixed(1)} MB).`
      );
    } finally {
      setDownloadingDay(null);
    }
  };

  const handleDownloadWav = (ep: JanuaryEpisode) => {
    const wavBytes = renderEpisodeWavBytes(ep, 44100);
    const blob = new Blob([wavBytes as BlobPart], { type: 'audio/wav' });
    const filename = `tag-${String(ep.day).padStart(2, '0')}-${ep.id}-tonspur.wav`;
    triggerBlobDownload(blob, filename);
    setDownloadStatus(
      `WAV-Tonspur gestartet: ${filename} (${(blob.size / (1024 * 1024)).toFixed(1)} MB).`
    );
  };

  const handleOpenInEditor = (ep: JanuaryEpisode) => {
    setDraftEpisode(structuredClone(ep));
    setSection('editor');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenScaleItemInEditor = (day: number, title: string, hook: string, subFormat: PovSubFormat) => {
    const base =
      JANUARY_EPISODES_1_14.find((e) => e.subFormat === subFormat) ??
      JANUARY_EPISODES_1_14[0];
    setDraftEpisode({
      ...structuredClone(base),
      id: `jan-${day}`,
      day,
      dateLabel: `${String(day).padStart(2, '0')}.01.2027`,
      title,
      shortTitle: title.slice(0, 26),
      hookOverlay: hook,
      subFormat,
    });
    setSection('editor');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const updateDraft = (patch: Partial<JanuaryEpisode>) => {
    setDraftEpisode((prev) => ({ ...prev, ...patch }));
  };

  return (
    <div className="max-w-[1280px] mx-auto px-5 md:px-10 py-10 md:py-14 space-y-10">
      {/* Masthead */}
      <header className="border-b border-[#E2E2DE] pb-8 space-y-5">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <div className="space-y-2 max-w-[780px]">
            <p className="font-mono text-[12px] tracking-wider uppercase text-[#1B3F8B]">
              3D-WebGL-Video-Studio · {JANUARY_STRATEGY_SUMMARY.period}
            </p>
            <h1 className="font-serif text-[34px] md:text-[46px] font-medium leading-[1.08] tracking-tight text-[#111110]">
              Echte 3D-POV-Videos &amp; Stereo-Reverb aus Code.
            </h1>
            <p className="text-[15.5px] leading-relaxed text-[#4F4F4B]">
              Alle <strong>Video-Texte, HUDs, Captions &amp; Hashtags sind auf Englisch</strong> für
              maximale weltweite For-You-Reichweite. <strong>Tag 01, 02, 03, 07 &amp; 08</strong> liegen
              direkt als fertige 64s-MP4-Dateien in echtem 3D bereit (alle 14 Szenen auch live im
              Studio renderbar) — für TikTok Creator Rewards (&gt;60 Sek.).
            </p>
          </div>
        </div>

        {/* Summary KPI line (no pills, crisp hairlines) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
          <div className="bg-white border border-[#E2E2DE] p-4">
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#5F5F5B]">
              3D-Szenen / MP4
            </p>
            <p className="font-serif text-[28px] font-medium text-[#111110] tabular-nums mt-1">
              14 / 4
            </p>
            <p className="text-[12.5px] text-[#5F5F5B]">
              Tag 01, 02, 03, 07 &amp; 08 fertige MP4 · Alle 14 in 3D
            </p>
          </div>
          <div className="bg-white border border-[#E2E2DE] p-4">
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#5F5F5B]">
              Januar Gesamtplan
            </p>
            <p className="font-serif text-[28px] font-medium text-[#111110] tabular-nums mt-1">
              48 Slots
            </p>
            <p className="text-[12.5px] text-[#5F5F5B]">1/Tag Test → 2/Tag Scale</p>
          </div>
          <div className="bg-white border border-[#E2E2DE] p-4">
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#5F5F5B]">
              Format &amp; Länge
            </p>
            <p className="font-serif text-[28px] font-medium text-[#111110] tabular-nums mt-1">
              9:16 · 64s
            </p>
            <p className="text-[12.5px] text-[#5F5F5B]">&gt;1 Min · Creator Rewards</p>
          </div>
          <div className="bg-white border border-[#E2E2DE] p-4">
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#5F5F5B]">
              Auto-Posting
            </p>
            <p className="font-serif text-[22px] font-medium text-[#111110] mt-2 leading-tight">
              Export-Workflow
            </p>
            <p className="text-[12.5px] text-[#5F5F5B] mt-1">
              TikTok-API benötigt OAuth-App
            </p>
          </div>
        </div>

        {/* Section Tabs */}
        <div className="flex flex-wrap items-center gap-6 border-t border-[#E2E2DE] pt-4">
          {[
            { id: 'library' as const, label: 'Tag 1–14 (3D-Bibliothek)', icon: Film },
            { id: 'editor' as const, label: 'Live-Editor & Neu-Render', icon: Sliders },
            { id: 'strategy' as const, label: 'Januar-Strategie (Tag 1–31)', icon: Sparkles },
            { id: 'account' as const, label: 'Account-Setup & Go-Live', icon: ShieldCheck },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id)}
                className={`relative inline-flex items-center gap-2 pb-2 text-[14px] font-medium cursor-pointer transition-colors ${
                  active ? 'text-[#111110]' : 'text-[#5F5F5B] hover:text-[#111110]'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-[#1B3F8B]"
                  />
                )}
              </button>
            );
          })}
        </div>
      </header>

      {/* SECTION 1: LIBRARY (DAYS 1–14 READY MP4S) */}
      {section === 'library' && (
        <div className="space-y-12">
          {/* Active Showcase Stage */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5 space-y-3">
              <div className="flex items-center justify-between border-b border-[#E2E2DE] pb-2">
                <span className="font-mono text-[11.5px] uppercase tracking-wider text-[#5F5F5B]">
                  Tag {String(selectedEpisode.day).padStart(2, '0')} · {selectedEpisode.dateLabel}
                </span>
                <div className="flex items-center gap-3 text-[12.5px]">
                  {PRE_RENDERED_3D_DAYS.has(selectedEpisode.day) && (
                    <button
                      type="button"
                      onClick={() => setPlayerMode('mp4')}
                      className={`cursor-pointer font-medium ${
                        playerMode === 'mp4'
                          ? 'text-[#1B3F8B] underline underline-offset-4'
                          : 'text-[#5F5F5B]'
                      }`}
                    >
                      3D MP4 (64s)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPlayerMode('live')}
                    className={`cursor-pointer font-medium ${
                      playerMode === 'live'
                        ? 'text-[#1B3F8B] underline underline-offset-4'
                        : 'text-[#5F5F5B]'
                    }`}
                  >
                    3D Live-Vorschau
                  </button>
                </div>
              </div>

              {playerMode === 'mp4' && PRE_RENDERED_3D_DAYS.has(selectedEpisode.day) ? (
                <div className="mx-auto w-full max-w-[330px] aspect-[9/16] bg-[#090D16] border border-[#E2E2DE] overflow-hidden">
                  <video
                    key={selectedEpisode.videoUrl}
                    controls
                    playsInline
                    loop
                    preload="metadata"
                    poster={selectedEpisode.posterUrl}
                    src={selectedEpisode.videoUrl}
                    className="w-full h-full object-cover"
                  />
                </div>
              ) : (
                <LivePovCanvas episode={selectedEpisode} />
              )}
            </div>

            {/* Right Metadata & Export Pack */}
            <div className="lg:col-span-7 bg-white border border-[#E2E2DE] p-6 md:p-8 space-y-6">
              <div className="space-y-2 border-b border-[#E2E2DE] pb-5">
                <p className="font-mono text-[12px] uppercase tracking-wider text-[#1B3F8B]">
                  {selectedEpisode.phase} · {selectedEpisode.subFormat} · {selectedEpisode.postingSlot}
                </p>
                <h2 className="font-serif text-[28px] md:text-[32px] font-medium leading-tight text-[#111110]">
                  {selectedEpisode.title}
                </h2>
                <p className="text-[14px] text-[#5F5F5B]">
                  Vorlage: {selectedEpisode.inspiredBy}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-[13.5px]">
                <div className="border border-[#E2E2DE] p-3.5 bg-[#F6F6F4]">
                  <p className="font-mono text-[11px] uppercase text-[#5F5F5B]">Hook-Text</p>
                  <p className="font-medium text-[#111110] mt-1">{selectedEpisode.hookOverlay}</p>
                </div>
                <div className="border border-[#E2E2DE] p-3.5 bg-[#F6F6F4]">
                  <p className="font-mono text-[11px] uppercase text-[#5F5F5B]">HUD-Eskalation</p>
                  <p className="font-medium text-[#111110] mt-1 tabular-nums">
                    {selectedEpisode.hud.startValue} → {selectedEpisode.hud.peakValue}{' '}
                    {selectedEpisode.hud.unit}
                  </p>
                </div>
                <div className="border border-[#E2E2DE] p-3.5 bg-[#F6F6F4]">
                  <p className="font-mono text-[11px] uppercase text-[#5F5F5B]">Payoff</p>
                  <p className="font-medium text-[#111110] mt-1">{selectedEpisode.payoffOverlay}</p>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-2 font-medium text-[14px] text-[#111110]">
                  <Music className="w-4 h-4 text-[#1B3F8B]" />
                  <span>Themen-Tonspur: {selectedEpisode.audio.label}</span>
                </div>
                <p className="text-[14px] leading-relaxed text-[#4F4F4B]">
                  {selectedEpisode.audio.description}
                </p>
              </div>

              <div className="space-y-2 border-t border-[#E2E2DE] pt-5">
                <p className="font-mono text-[11px] uppercase tracking-wider text-[#5F5F5B]">
                  TikTok Caption &amp; Hashtags
                </p>
                <p className="text-[14.5px] text-[#111110] leading-relaxed">
                  {selectedEpisode.caption}
                </p>
                <p className="font-mono text-[12.5px] text-[#1B3F8B]">
                  {selectedEpisode.hashtags.join(' ')}
                </p>
              </div>

              <p className="text-[13.5px] text-[#4F4F4B] border-l-2 border-[#1B3F8B] pl-3.5">
                {selectedEpisode.whyItWorks}
              </p>

              {/* Export Actions */}
              <div className="flex flex-wrap gap-3 pt-2 border-t border-[#E2E2DE]">
                {PRE_RENDERED_3D_DAYS.has(selectedEpisode.day) ? (
                  <button
                    type="button"
                    onClick={() => void handleDownloadMp4(selectedEpisode)}
                    disabled={downloadingDay !== null}
                    className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#1B3F8B] hover:bg-[#14306C] disabled:opacity-60 text-white text-[13.5px] font-medium rounded-sm min-h-[42px] cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    {downloadingDay === selectedEpisode.day
                      ? 'Lade & prüfe MP4 ...'
                      : '3D MP4 herunterladen (64s)'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setPlayerMode('live');
                      window.scrollTo({ top: 180, behavior: 'smooth' });
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#1B3F8B] hover:bg-[#14306C] text-white text-[13.5px] font-medium rounded-sm min-h-[42px] cursor-pointer"
                  >
                    <Play className="w-4 h-4" />
                    In 3D öffnen &amp; als MP4 exportieren
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => handleDownloadWav(selectedEpisode)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 border border-[#E2E2DE] hover:border-[#111110] text-[#111110] text-[13.5px] font-medium rounded-sm cursor-pointer min-h-[42px]"
                >
                  <Music className="w-4 h-4" />
                  Tonspur (.WAV)
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopyCaption(selectedEpisode)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 border border-[#E2E2DE] hover:border-[#111110] text-[#111110] text-[13.5px] font-medium rounded-sm cursor-pointer min-h-[42px]"
                >
                  {copiedId === selectedEpisode.id ? (
                    <Check className="w-4 h-4 text-[#166534]" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                  {copiedId === selectedEpisode.id ? 'Kopiert' : 'Caption kopieren'}
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenInEditor(selectedEpisode)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 border border-[#111110] hover:bg-[#111110] hover:text-white text-[#111110] text-[13.5px] font-medium rounded-sm cursor-pointer min-h-[42px] transition-colors"
                >
                  <Sliders className="w-4 h-4" />
                  Im Editor anpassen
                </button>
              </div>
              {downloadStatus && (
                <p
                  role="status"
                  className="text-[12.5px] font-mono text-[#1B3F8B] bg-[#F1F4FA] border border-[#D4DDF0] px-3 py-2"
                >
                  {downloadStatus}
                </p>
              )}
            </div>
          </div>

          {/* 14-Episode Grid */}
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E2DE] pb-3">
              <h2 className="font-serif text-[24px] font-medium text-[#111110]">
                Alle 14 3D-Episoden (Tag 01 – 14 · je 64s)
              </h2>
              <div className="flex flex-wrap items-center gap-4 text-[13px]">
                {SUB_FORMATS.map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setFormatFilter(fmt)}
                    className={`cursor-pointer pb-1 transition-colors ${
                      formatFilter === fmt
                        ? 'text-[#1B3F8B] font-medium border-b-2 border-[#1B3F8B]'
                        : 'text-[#5F5F5B] hover:text-[#111110]'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
              {filteredEpisodes.map((ep) => {
                const isSelected = ep.id === selectedEpisode.id;
                return (
                  <article
                    key={ep.id}
                    className={`bg-white border transition-colors flex flex-col ${
                      isSelected ? 'border-[#1B3F8B] ring-1 ring-[#1B3F8B]' : 'border-[#E2E2DE]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(ep.id);
                        setPlayerMode(PRE_RENDERED_3D_DAYS.has(ep.day) ? 'mp4' : 'live');
                        window.scrollTo({ top: 180, behavior: 'smooth' });
                      }}
                      className="relative aspect-[9/12] w-full bg-[#090D16] overflow-hidden cursor-pointer group text-left"
                    >
                      <img
                        src={ep.posterUrl}
                        alt={ep.title}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/25" />
                      <div className="absolute top-3 left-3 font-mono text-[11px] font-bold text-white bg-black/70 px-2 py-1">
                        TAG {String(ep.day).padStart(2, '0')} · {PRE_RENDERED_3D_DAYS.has(ep.day) ? '3D MP4' : '3D LIVE'}
                      </div>
                      <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between text-white">
                        <span className="font-mono text-[11px] uppercase tracking-wide">
                          {ep.subFormat} · {ep.durationSec}s
                        </span>
                        <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-white/90 text-[#111110]">
                          <Play className="w-3.5 h-3.5 ml-0.5" />
                        </span>
                      </div>
                    </button>

                    <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                      <div className="space-y-1">
                        <h3 className="font-serif text-[17px] leading-snug text-[#111110] font-medium">
                          {ep.title}
                        </h3>
                        <p className="text-[12.5px] text-[#5F5F5B]">
                          Ton: {ep.audio.label}
                        </p>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-[#E2E2DE] text-[12.5px]">
                        {PRE_RENDERED_3D_DAYS.has(ep.day) ? (
                          <button
                            type="button"
                            onClick={() => void handleDownloadMp4(ep)}
                            disabled={downloadingDay !== null}
                            className="inline-flex items-center gap-1.5 text-[#1B3F8B] hover:underline disabled:opacity-60 font-medium cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            {downloadingDay === ep.day ? 'Lädt ...' : 'MP4 (64s)'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedId(ep.id);
                              setPlayerMode('live');
                              window.scrollTo({ top: 180, behavior: 'smooth' });
                            }}
                            className="inline-flex items-center gap-1.5 text-[#1B3F8B] hover:underline font-medium cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" />
                            3D-Vorschau
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleOpenInEditor(ep)}
                          className="text-[#5F5F5B] hover:text-[#111110] cursor-pointer font-medium"
                        >
                          Bearbeiten
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* SECTION 2: LIVE PROCEDURAL EDITOR & RENDERER */}
      {section === 'editor' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5">
            <LivePovCanvas episode={draftEpisode} />
          </div>

          <div className="lg:col-span-7 bg-white border border-[#E2E2DE] p-6 md:p-8 space-y-6">
            <div className="border-b border-[#E2E2DE] pb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-wider text-[#1B3F8B]">
                  Live-Generator (Three.js 3D + Stereo-Reverb)
                </p>
                <h2 className="font-serif text-[26px] font-medium text-[#111110]">
                  Eigenes 3D-POV-Video (&gt;1 Min) bauen
                </h2>
              </div>
              <select
                aria-label="Vorlage laden"
                value={draftEpisode.id}
                onChange={(e) => {
                  const found = JANUARY_EPISODES_1_14.find((x) => x.id === e.target.value);
                  if (found) setDraftEpisode(structuredClone(found));
                }}
                className="border border-[#E2E2DE] bg-[#F6F6F4] px-3 py-2 text-[13px] rounded-sm"
              >
                {JANUARY_EPISODES_1_14.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    Vorlage Tag {String(ep.day).padStart(2, '0')}: {ep.shortTitle}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="space-y-1 text-[13px] font-medium text-[#111110]">
                <span>Szenen-Typ (POV-Rig)</span>
                <select
                  value={draftEpisode.sceneType}
                  onChange={(e) =>
                    updateDraft({ sceneType: e.target.value as PovSceneType })
                  }
                  className="w-full border border-[#E2E2DE] px-3 py-2 text-[13.5px] bg-white rounded-sm"
                >
                  {SCENE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-[13px] font-medium text-[#111110]">
                <span>Umgebung / Welt</span>
                <select
                  value={draftEpisode.environment}
                  onChange={(e) =>
                    updateDraft({ environment: e.target.value as PovEnvironment })
                  }
                  className="w-full border border-[#E2E2DE] px-3 py-2 text-[13.5px] bg-white rounded-sm"
                >
                  {ENV_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-[13px] font-medium text-[#111110]">
                <span>Hook-Text (0–4s)</span>
                <input
                  type="text"
                  value={draftEpisode.hookOverlay}
                  onChange={(e) => updateDraft({ hookOverlay: e.target.value.toUpperCase() })}
                  className="w-full border border-[#E2E2DE] px-3 py-2 text-[13.5px] rounded-sm"
                />
              </label>

              <label className="space-y-1 text-[13px] font-medium text-[#111110]">
                <span>Eskalations-Text (Stufe 2–4)</span>
                <input
                  type="text"
                  value={draftEpisode.escalationOverlay}
                  onChange={(e) =>
                    updateDraft({ escalationOverlay: e.target.value.toUpperCase() })
                  }
                  className="w-full border border-[#E2E2DE] px-3 py-2 text-[13.5px] rounded-sm"
                />
              </label>

              <label className="space-y-1 text-[13px] font-medium text-[#111110]">
                <span>HUD-Kennzahl</span>
                <input
                  type="text"
                  value={draftEpisode.hud.label}
                  onChange={(e) =>
                    updateDraft({
                      hud: { ...draftEpisode.hud, label: e.target.value.toUpperCase() },
                    })
                  }
                  className="w-full border border-[#E2E2DE] px-3 py-2 text-[13.5px] rounded-sm"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-[13px] font-medium text-[#111110]">
                  <span>Peak-Wert</span>
                  <input
                    type="number"
                    value={draftEpisode.hud.peakValue}
                    onChange={(e) =>
                      updateDraft({
                        hud: { ...draftEpisode.hud, peakValue: Number(e.target.value) || 0 },
                      })
                    }
                    className="w-full border border-[#E2E2DE] px-3 py-2 text-[13.5px] rounded-sm tabular-nums"
                  />
                </label>
                <label className="space-y-1 text-[13px] font-medium text-[#111110]">
                  <span>Einheit</span>
                  <input
                    type="text"
                    value={draftEpisode.hud.unit}
                    onChange={(e) =>
                      updateDraft({
                        hud: { ...draftEpisode.hud, unit: e.target.value },
                      })
                    }
                    className="w-full border border-[#E2E2DE] px-3 py-2 text-[13.5px] rounded-sm"
                  />
                </label>
              </div>
            </div>

            {/* Audio Synthesizer Controls */}
            <div className="border-t border-[#E2E2DE] pt-5 space-y-4">
              <div className="flex items-center gap-2">
                <Music className="w-4 h-4 text-[#1B3F8B]" />
                <h3 className="font-serif text-[20px] font-medium text-[#111110]">
                  Tonspur-Synthesizer (passend zum Thema)
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="space-y-1 text-[13px] font-medium text-[#111110]">
                  <span>Musik-Stimmung</span>
                  <select
                    value={draftEpisode.audio.mood}
                    onChange={(e) =>
                      updateDraft({
                        audio: {
                          ...draftEpisode.audio,
                          mood: e.target.value as PovMusicMood,
                        },
                      })
                    }
                    className="w-full border border-[#E2E2DE] px-3 py-2 text-[13px] bg-white rounded-sm"
                  >
                    {MOOD_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-[13px] font-medium text-[#111110]">
                  <span>Payoff-Effekt</span>
                  <select
                    value={draftEpisode.audio.payoffType}
                    onChange={(e) =>
                      updateDraft({
                        audio: {
                          ...draftEpisode.audio,
                          payoffType: e.target.value as PovPayoffType,
                        },
                      })
                    }
                    className="w-full border border-[#E2E2DE] px-3 py-2 text-[13px] bg-white rounded-sm"
                  >
                    {PAYOFF_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-[13px] font-medium text-[#111110]">
                  <span>Dauer (Sek., &gt;60s für Geld)</span>
                  <input
                    type="number"
                    min={60}
                    max={90}
                    value={draftEpisode.durationSec}
                    onChange={(e) =>
                      updateDraft({
                        durationSec: Math.max(60, Math.min(90, Number(e.target.value) || 64)),
                      })
                    }
                    className="w-full border border-[#E2E2DE] px-3 py-2 text-[13px] rounded-sm tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 pt-1">
                {[
                  { key: 'windLevel' as const, label: 'Fahrtwind / Sturm' },
                  { key: 'waterLevel' as const, label: 'Wasser / Eis-Rauschen' },
                  { key: 'metalCreak' as const, label: 'Ketten / Metall-Knarzen' },
                  { key: 'ratchetClicks' as const, label: 'Kettenlift / Rattern' },
                  { key: 'subBassLevel' as const, label: 'Tiefbass & Herzschlag' },
                ].map((s) => (
                  <label key={s.key} className="space-y-1 text-[12.5px] text-[#4F4F4B]">
                    <div className="flex justify-between">
                      <span>{s.label}</span>
                      <span className="font-mono tabular-nums text-[#111110]">
                        {Math.round(draftEpisode.audio[s.key] * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={draftEpisode.audio[s.key]}
                      onChange={(e) =>
                        updateDraft({
                          audio: {
                            ...draftEpisode.audio,
                            [s.key]: Number(e.target.value),
                          },
                        })
                      }
                      className="w-full accent-[#1B3F8B] cursor-pointer"
                    />
                  </label>
                ))}

                <label className="space-y-1 text-[12.5px] text-[#4F4F4B]">
                  <div className="flex justify-between">
                    <span>Tempo (BPM)</span>
                    <span className="font-mono tabular-nums text-[#111110]">
                      {draftEpisode.audio.tempoBpm}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={90}
                    max={150}
                    step={2}
                    value={draftEpisode.audio.tempoBpm}
                    onChange={(e) =>
                      updateDraft({
                        audio: {
                          ...draftEpisode.audio,
                          tempoBpm: Number(e.target.value),
                        },
                      })
                    }
                    className="w-full accent-[#1B3F8B] cursor-pointer"
                  />
                </label>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 3: COMPLETE JANUARY 2027 STRATEGY & DAYS 15-31 PLAN */}
      {section === 'strategy' && (
        <div className="space-y-10">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <article className="bg-white border border-[#E2E2DE] p-6 space-y-3">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#1B3F8B]">
                Analyse der beiden Vorlagen-Reels
              </p>
              <h3 className="font-serif text-[24px] font-medium text-[#111110]">
                Warum diese Formel viral geht
              </h3>
              <ul className="space-y-2.5 text-[14.5px] text-[#4F4F4B] leading-relaxed list-disc pl-5">
                <li>
                  <strong className="text-[#111110]">Reel 1 (@wobwontfall · 276K Likes):</strong>{' '}
                  Steiler werdende Wasserrutsche in der Ego-Perspektive mit rotem Griffbügel,
                  klares Ziel („Even steeper“) und nasser Payoff in 18,8 Sekunden.
                </li>
                <li>
                  <strong className="text-[#111110]">Reel 2 (@thecurioushappyfamily · 806K Likes/24h):</strong>{' '}
                  1.000m-Schaukel mit explizitem <span className="font-mono">AI content</span>-Label!
                  Sichtbare Handschuhe &amp; Sneaker, Live-Höhenzähler (<span className="font-mono">0,5 m → 1.000 m</span>)
                  und roter Countdown vor dem Sturzflug.
                </li>
                <li>
                  <strong className="text-[#111110]">Kein Sprachproblem:</strong> Die Zahl oben
                  und das Körpergefühl funktionieren auf Deutsch, Englisch, Spanisch und Portugiesisch sofort.
                </li>
              </ul>
            </article>

            <article className="bg-white border border-[#E2E2DE] p-6 space-y-3">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#1B3F8B]">
                Monetarisierung &amp; Auto-Posting
              </p>
              <h3 className="font-serif text-[24px] font-medium text-[#111110]">
                Warum jedes Video 64 Sekunden lang ist
              </h3>
              <ul className="space-y-2.5 text-[14.5px] text-[#4F4F4B] leading-relaxed list-disc pl-5">
                <li>
                  <strong className="text-[#111110]">Creator Rewards Pflicht (&gt;60s):</strong>{' '}
                  {JANUARY_STRATEGY_SUMMARY.monetizationNote}
                </li>
                <li>
                  <strong className="text-[#111110]">4-Stufen-Spannungsbogen (auf Englisch):</strong>{' '}
                  <em>STAGE 1 (Normal) → STAGE 2 (Extreme) → STAGE 3 (Impossible) → STAGE 4 (Finale mit 3-2-1 Countdown)</em>{' '}
                  setzt alle 16 Sekunden einen Mini-Reiz gegen Absprünge.
                </li>
                <li>
                  <strong className="text-[#111110]">Zum Auto-Posting:</strong>{' '}
                  {JANUARY_STRATEGY_SUMMARY.autoPostReality}
                </li>
              </ul>
            </article>
          </div>

          {/* Days 15–31 Scaling Table */}
          <section className="bg-white border border-[#E2E2DE]">
            <div className="p-6 border-b border-[#E2E2DE]">
              <h2 className="font-serif text-[24px] font-medium text-[#111110]">
                Skalierungsplan Tag 15–31 (mit 1 Klick im Editor öffnen)
              </h2>
              <p className="text-[14px] text-[#5F5F5B] mt-1">
                Sobald du ab 15. Januar deine 2 Gewinner aus Woche 1–2 kennst, kannst du jedes
                dieser Konzepte sofort im Live-Editor anpassen und als MP4 herunterladen.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[13.5px]">
                <thead>
                  <tr className="border-b border-[#E2E2DE] bg-[#F6F6F4] font-mono text-[11px] uppercase tracking-wider text-[#5F5F5B]">
                    <th className="py-3 px-4">Tag</th>
                    <th className="py-3 px-4">Slots</th>
                    <th className="py-3 px-4">Format</th>
                    <th className="py-3 px-4">Konzept (2×/Tag)</th>
                    <th className="py-3 px-4">Hook</th>
                    <th className="py-3 px-4 text-right">Aktion</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E2DE]">
                  {JANUARY_SCALE_PLAN_15_31.map((row) => (
                    <tr key={row.day} className="hover:bg-[#F6F6F4]/60">
                      <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap text-[#111110]">
                        Tag {row.day} ({row.dateLabel.slice(0, 5)})
                      </td>
                      <td className="py-3 px-4 font-mono text-[12px] whitespace-nowrap text-[#5F5F5B]">
                        {row.slot}
                      </td>
                      <td className="py-3 px-4 font-medium text-[#1B3F8B]">
                        {row.subFormat}
                      </td>
                      <td className="py-3 px-4 text-[#111110]">
                        <div className="font-medium">{row.title}</div>
                        <div className="text-[12px] text-[#5F5F5B]">{row.rationale}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[12px] text-[#111110]">
                        {row.hook}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            handleOpenScaleItemInEditor(
                              row.day,
                              row.title,
                              row.hook,
                              row.subFormat
                            )
                          }
                          className="text-[#1B3F8B] hover:underline font-medium cursor-pointer"
                        >
                          Im Editor öffnen
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* SECTION 4: TIKTOK ACCOUNT SETUP & GO-LIVE GUIDE */}
      {section === 'account' && (
        <div className="space-y-8">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <article className="bg-white border border-[#E2E2DE] p-6 space-y-4">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#1B3F8B]">
                Schritt 1 · Kontotyp (Pflicht für Geld)
              </p>
              <h3 className="font-serif text-[24px] font-medium text-[#111110]">
                Persönliches Konto — niemals Business
              </h3>
              <ul className="space-y-2.5 text-[14.5px] text-[#4F4F4B] leading-relaxed list-disc pl-5">
                <li>
                  <strong className="text-[#111110]">Persönliches Konto wählen:</strong>{' '}
                  Nur persönliche Konten sind für das TikTok Creator Rewards Program berechtigt.
                  Business-Konten werden automatisch ausgeschlossen.
                </li>
                <li>
                  <strong className="text-[#111110]">Region &amp; Alter:</strong>{' '}
                  Echtes Geburtsdatum (mind. 18 Jahre) und Region Deutschland/DACH nutzen — keine VPNs
                  bei der Erstellung, da dies Shadowbans oder Auszahlungssperren auslösen kann.
                </li>
                <li>
                  <strong className="text-[#111110]">Sicherheit:</strong> 2-Faktor-Authentifizierung
                  (Authenticator-App) und verifizierte E-Mail + Handynummer direkt hinterlegen.
                </li>
              </ul>
            </article>

            <article className="bg-white border border-[#E2E2DE] p-6 space-y-4">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#1B3F8B]">
                Schritt 2 · Profil, Handle &amp; Bio
              </p>
              <h3 className="font-serif text-[24px] font-medium text-[#111110]">
                Sofort erkennbare POV-Nische
              </h3>
              <div className="space-y-3 text-[14px] text-[#4F4F4B]">
                <div className="border border-[#E2E2DE] bg-[#F6F6F4] p-4 flex flex-col sm:flex-row sm:items-center gap-4">
                  <div className="flex items-center gap-3 shrink-0">
                    <img
                      src={PROFILE_AVATAR_URL}
                      alt="TikTok Profilbild Vorschau (Rund)"
                      referrerPolicy="no-referrer"
                      className="w-20 h-20 rounded-full object-cover border-2 border-[#111110] shadow-sm"
                    />
                    <img
                      src={PROFILE_AVATAR_URL}
                      alt="TikTok Profilbild Original (1:1)"
                      referrerPolicy="no-referrer"
                      className="w-16 h-16 rounded-sm object-cover border border-[#D4D4CE]"
                    />
                  </div>
                  <div className="flex-1 space-y-2">
                    <p className="font-mono text-[11px] uppercase text-[#5F5F5B]">
                      Fertiges Profilbild (1:1 · Höhenangst-POV)
                    </p>
                    <p className="text-[13px] text-[#4F4F4B] leading-snug">
                      1.000m-Schaukelblick mit echten Händen, Stahlketten und Sneakern über der Skyline — funktioniert auch als winziger 40px-Kreis auf der FYP.
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleDownloadAvatar()}
                      className="inline-flex items-center gap-2 bg-[#111110] hover:bg-[#1B3F8B] text-white font-mono text-[11px] uppercase tracking-wider px-3.5 py-2 transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Profilbild herunterladen (.jpg)
                    </button>
                  </div>
                </div>

                <div className="border border-[#E2E2DE] bg-[#F6F6F4] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-mono text-[11px] uppercase text-[#5F5F5B]">
                      Anzeigename &amp; Handle-Ideen
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleCopyText('name-main', "Don't Look Down POV")}
                      className="inline-flex items-center gap-1 font-mono text-[10px] uppercase text-[#1B3F8B] hover:underline cursor-pointer"
                    >
                      {copiedId === 'name-main' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      Name kopieren
                    </button>
                  </div>
                  <p className="text-[#111110] font-medium">
                    Name: <span className="font-semibold">Don&apos;t Look Down POV</span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {['@wouldyou.pov', '@infinite.heights.pov', '@nobail.pov', '@too.high.pov'].map((h) => (
                      <button
                        key={h}
                        type="button"
                        onClick={() => void handleCopyText(`handle-${h}`, h)}
                        className="inline-flex items-center gap-1.5 bg-white border border-[#D4D4CE] hover:border-[#1B3F8B] px-2.5 py-1 font-mono text-[12px] text-[#111110] cursor-pointer transition-colors"
                      >
                        {copiedId === `handle-${h}` ? (
                          <Check className="w-3 h-3 text-emerald-700" />
                        ) : (
                          <Copy className="w-3 h-3 text-[#5F5F5B]" />
                        )}
                        {h}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="border border-[#E2E2DE] bg-[#F6F6F4] p-3.5 space-y-2.5">
                  <p className="font-mono text-[11px] uppercase text-[#5F5F5B]">
                    Fertige TikTok-Bios (unter dem 80-Zeichen-Limit)
                  </p>
                  {PROFILE_BIO_OPTIONS.map((bio) => (
                    <div
                      key={bio.id}
                      className="bg-white border border-[#E2E2DE] p-2.5 flex items-start justify-between gap-3"
                    >
                      <div className="space-y-0.5">
                        <p className="font-mono text-[10px] uppercase text-[#5F5F5B]">
                          {bio.label} · {bio.text.length}/80 Zeichen
                        </p>
                        <p className="text-[#111110] font-medium">{bio.text}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyText(bio.id, bio.text)}
                        className="shrink-0 inline-flex items-center gap-1 border border-[#D4D4CE] hover:border-[#1B3F8B] px-2.5 py-1 font-mono text-[10px] uppercase text-[#111110] cursor-pointer transition-colors"
                      >
                        {copiedId === bio.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-700" />
                            Kopiert
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            Kopieren
                          </>
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </article>

            <article className="bg-white border border-[#E2E2DE] p-6 space-y-4">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#1B3F8B]">
                Schritt 3 · 3-Tage-Warm-Up (Kein Bot-Signal)
              </p>
              <h3 className="font-serif text-[24px] font-medium text-[#111110]">
                Vor dem ersten Upload Vertrauen aufbauen
              </h3>
              <ul className="space-y-2.5 text-[14.5px] text-[#4F4F4B] leading-relaxed list-disc pl-5">
                <li>
                  <strong className="text-[#111110]">Tag 1–2 (nur konsumieren):</strong> 15–20 Min/Tag
                  auf der For-You-Page nach „POV rollercoaster“, „giant swing“, „waterslide POV“
                  suchen, komplett anschauen, vereinzelt liken &amp; speichern.
                </li>
                <li>
                  <strong className="text-[#111110]">Tag 3 (erster Test-Upload):</strong>{' '}
                  Tag 01 (64s MP4) um <strong>18:30 CET</strong> hochladen. Danach 30 Min auf echte
                  Kommentare antworten (Fragen wie „Bei wie viel Metern hättest du losgelassen?“).
                </li>
                <li>
                  <strong className="text-[#111110]">Nie löschen:</strong> Schlechte Videos nicht
                  sofort löschen (wirkt spammy), sondern ab 3–7 Tagen auf „Nur ich“ stellen, falls nötig.
                </li>
              </ul>
            </article>

            <article className="bg-white border border-[#E2E2DE] p-6 space-y-4">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#1B3F8B]">
                Schritt 4 · Upload, AIGC-Label &amp; Zeiten
              </p>
              <h3 className="font-serif text-[24px] font-medium text-[#111110]">
                Regelkonform &amp; maximaler RPM
              </h3>
              <ul className="space-y-2.5 text-[14.5px] text-[#4F4F4B] leading-relaxed list-disc pl-5">
                <li>
                  <strong className="text-[#111110]">AIGC-Label aktivieren:</strong> Beim Upload unter
                  „Weitere Optionen“ → <em>KI-generierte Inhalte</em> einschalten (erhöht Vertrauen
                  &amp; erfüllt TikTok-/EU-Richtlinien — genau wie die 806K-Like-Vorlage).
                </li>
                <li>
                  <strong className="text-[#111110]">Beste Posting-Zeiten (DACH):</strong>{' '}
                  Woche 1–2: 1× täglich um <strong>18:30 CET</strong>. Ab Woche 3 (Scale):{' '}
                  <strong>13:00 CET</strong> + <strong>18:30 CET</strong>.
                </li>
                <li>
                  <strong className="text-[#111110]">Datei-Qualität:</strong> Direkt über den
                  Download-Button dieses Studios laden — universelles H.264 Main@4.0, yuv420p,
                  48 kHz Stereo AAC-LC, 64s ohne Qualitätsverlust.
                </li>
              </ul>
            </article>
          </div>

          <section className="bg-white border border-[#E2E2DE] p-6 md:p-8 space-y-5">
            <div className="border-b border-[#E2E2DE] pb-4">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#1B3F8B]">
                Dopamin-Checkliste &amp; Monetarisierungs-Fahrplan
              </p>
              <h2 className="font-serif text-[24px] font-medium text-[#111110] mt-1">
                So bleiben Zuschauer bis Sekunde 64 — und ab wann zahlt TikTok
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 text-[14px]">
              <div className="border border-[#E2E2DE] p-4 space-y-2">
                <p className="font-mono text-[11px] uppercase text-[#1B3F8B]">Retention / Dopamin</p>
                <p className="font-medium text-[#111110]">Anti-Scroll-Mechanik</p>
                <ul className="text-[#4F4F4B] space-y-1.5 list-disc pl-4">
                  <li>Hook in 1,0 Sek. („WOULD YOU KEEP SWINGING?“)</li>
                  <li>Open-Loop-Balken oben (<em>TARGET: EIFFEL TOWER · 300m</em>)</li>
                  <li>Mikro-Belohnung &amp; FOV-Punch alle 4–7 Sek.</li>
                  <li>3-2-1 Countdown + Sturzflug bei Sek. 55–64</li>
                </ul>
              </div>

              <div className="border border-[#E2E2DE] p-4 space-y-2">
                <p className="font-mono text-[11px] uppercase text-[#1B3F8B]">Einstiegshürden</p>
                <p className="font-medium text-[#111110]">Creator Rewards Voraussetzungen</p>
                <ul className="text-[#4F4F4B] space-y-1.5 list-disc pl-4">
                  <li><strong>10.000 Follower</strong> (organisch)</li>
                  <li><strong>100.000 Views</strong> in letzten 30 Tagen</li>
                  <li>Mind. 18 Jahre &amp; berechtigte Region (DE)</li>
                  <li>Original-Videos strikt <strong>&gt; 60 Sek.</strong> (alle hier: 64s)</li>
                </ul>
              </div>

              <div className="border border-[#E2E2DE] p-4 space-y-2">
                <p className="font-mono text-[11px] uppercase text-[#1B3F8B]">Wachstums-KPI</p>
                <p className="font-medium text-[#111110]">Was du ab Tag 4 prüfst</p>
                <ul className="text-[#4F4F4B] space-y-1.5 list-disc pl-4">
                  <li>3-Sek-Hold-Rate: Ziel <strong>&gt; 65 %</strong></li>
                  <li>Ø Wiedergabedauer: Ziel <strong>&gt; 24 Sek.</strong></li>
                  <li>Completion-Rate: Ziel <strong>&gt; 15 %</strong></li>
                  <li>Qualifizierte FYP-Views: mind. 5 Sek. geschaut</li>
                </ul>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
