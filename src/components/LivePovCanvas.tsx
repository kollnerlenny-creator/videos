import { useEffect, useRef, useState } from 'react';
import { Download, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import type { JanuaryEpisode } from '../types/videoStudio';
import { renderEpisodeWavBytes, synthesizeEpisodeAudio } from '../utils/audioSynth';
import { formatMetricWithUnit, sampleEpisodeState } from '../utils/januaryMath';
import { createPov3DController, type CityPhotoAssets, type Pov3DController } from '../utils/pov3dEngine';
import brickFacadeUrl from '../assets/images/nyc_brick_facade_1798795213849.jpg';
import glassFacadeUrl from '../assets/images/nyc_glass_facade_1798795212959.jpg';
import stoneFacadeUrl from '../assets/images/nyc_stone_facade_1798795212666.jpg';
import rooftopUrl from '../assets/images/nyc_rooftop_aerial_1798795213264.jpg';
import duskHorizonUrl from '../assets/images/nyc_dusk_horizon_1798795216369.jpg';
import parkGrassUrl from '../assets/images/nyc_park_ground_1798795216049.jpg';

function loadHtmlImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function loadManhattanPhotoAssets(): Promise<CityPhotoAssets> {
  const [brickFacade, glassFacade, stoneFacade, rooftop, duskHorizon, parkGrass] =
    await Promise.all([
      loadHtmlImage(brickFacadeUrl),
      loadHtmlImage(glassFacadeUrl),
      loadHtmlImage(stoneFacadeUrl),
      loadHtmlImage(rooftopUrl),
      loadHtmlImage(duskHorizonUrl),
      loadHtmlImage(parkGrassUrl),
    ]);
  return { brickFacade, glassFacade, stoneFacade, rooftop, duskHorizon, parkGrass };
}

interface LivePovCanvasProps {
  episode: JanuaryEpisode;
  width?: number;
  height?: number;
}

export function LivePovCanvas({
  episode,
  width = 720,
  height = 1280,
}: LivePovCanvasProps) {
  const webglCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hudCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<Pov3DController | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const startWallRef = useRef<number>(0);
  const pauseTimeRef = useRef<number>(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const isMountedRef = useRef(true);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(Math.min(40, episode.durationSec * 0.62));
  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  const stopLoops = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const stopAudio = () => {
    try {
      if (sourceNodeRef.current) {
        sourceNodeRef.current.stop();
        sourceNodeRef.current.disconnect();
        sourceNodeRef.current = null;
      }
    } catch {
      // Ignore already stopped audio nodes
    }
  };

  const drawAt = (t: number) => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.renderAt(t);
  };

  // Mount isolated Three.js WebGL controller whenever episode changes
  useEffect(() => {
    isMountedRef.current = true;
    let cancelled = false;
    stopAudio();
    stopLoops();
    setIsPlaying(false);
    setWebglError(null);

    const glCanvas = webglCanvasRef.current;
    const hudCanvas = hudCanvasRef.current;
    if (!glCanvas || !hudCanvas) return;

    const mountController = (photoAssets?: CityPhotoAssets) => {
      if (cancelled) return;
      controllerRef.current?.dispose();
      try {
        const ctrl = createPov3DController(glCanvas, hudCanvas, episode, width, height, photoAssets);
        controllerRef.current = ctrl;
        const previewT = Math.min(40, episode.durationSec * 0.62);
        pauseTimeRef.current = previewT;
        setCurrentTime(previewT);
        ctrl.renderAt(previewT);
      } catch {
        setWebglError(
          '3D-WebGL konnte in diesem Browser nicht gestartet werden. Nutze den MP4-Player.'
        );
      }
    };

    if (episode.day === 1) {
      void loadManhattanPhotoAssets().then((assets) => mountController(assets));
    } else {
      mountController();
    }

    return () => {
      cancelled = true;
      isMountedRef.current = false;
      stopAudio();
      stopLoops();
      controllerRef.current?.dispose();
      controllerRef.current = null;
    };
  }, [episode, width, height]);

  // Update mute live
  useEffect(() => {
    if (gainNodeRef.current && audioCtxRef.current) {
      gainNodeRef.current.gain.setValueAtTime(
        isMuted ? 0 : 0.95,
        audioCtxRef.current.currentTime
      );
    }
  }, [isMuted]);

  const startPlayback = async (fromSec: number) => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;

    stopAudio();
    stopLoops();
    setIsPlaying(true);
    const offset = fromSec >= episode.durationSec - 0.15 ? 0 : fromSec;
    pauseTimeRef.current = offset;
    startWallRef.current = performance.now() - offset * 1000;

    // Synthesize exact theme-matched stereo Web Audio track (with Schroeder reverb)
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new Ctx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const { left, right, sampleRate } = synthesizeEpisodeAudio(episode, 44100);
      const buf = ctx.createBuffer(2, left.length, sampleRate);
      buf.copyToChannel(new Float32Array(left), 0);
      buf.copyToChannel(new Float32Array(right), 1);

      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = isMuted ? 0 : 0.95;
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(0, offset);
      sourceNodeRef.current = src;
      gainNodeRef.current = gain;
    } catch {
      // Visual playback continues even if browser blocks audio context
    }

    const tick = () => {
      if (!isMountedRef.current || !controllerRef.current) return;
      const elapsed = (performance.now() - startWallRef.current) / 1000;
      if (elapsed >= episode.durationSec) {
        drawAt(episode.durationSec);
        setCurrentTime(episode.durationSec);
        pauseTimeRef.current = 0;
        setIsPlaying(false);
        stopAudio();
        return;
      }
      drawAt(elapsed);
      setCurrentTime(elapsed);

      if (controllerRef.current.isSoftwareGl) {
        timerRef.current = window.setTimeout(tick, 120);
      } else {
        rafRef.current = requestAnimationFrame(tick);
      }
    };
    tick();
  };

  const handleTogglePlay = () => {
    if (isPlaying) {
      stopLoops();
      pauseTimeRef.current = currentTime;
      stopAudio();
      setIsPlaying(false);
    } else {
      void startPlayback(pauseTimeRef.current);
    }
  };

  const handleScrub = (nextTime: number) => {
    stopLoops();
    stopAudio();
    setIsPlaying(false);
    pauseTimeRef.current = nextTime;
    setCurrentTime(nextTime);
    drawAt(nextTime);
  };

  const handleDownloadWav = () => {
    const wavBytes = renderEpisodeWavBytes(episode, 44100);
    const blob = new Blob([wavBytes as BlobPart], { type: 'audio/wav' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tag-${String(episode.day).padStart(2, '0')}-${episode.id}-tonspur.wav`;
    document.body.appendChild(a);
    a.click();
    // Keep Blob URL alive long enough for large WAV downloads to finish writing
    window.setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 60_000);
  };

  const handleExportVideo = async () => {
    const glCanvas = webglCanvasRef.current;
    const hudCanvas = hudCanvasRef.current;
    const ctrl = controllerRef.current;
    if (!glCanvas || !hudCanvas || !ctrl || isExporting) return;

    if (typeof MediaRecorder === 'undefined') {
      setExportStatus('Dieser Browser unterstützt keine direkte Video-Aufnahme.');
      return;
    }

    stopAudio();
    stopLoops();
    setIsPlaying(false);
    setIsExporting(true);
    setExportStatus('3D-Szene & Stereo-Ton werden vorbereitet...');

    try {
      // Composite WebGL 3D layer + transparent 2D HUD canvas onto one offscreen canvas
      const compCanvas = document.createElement('canvas');
      compCanvas.width = width;
      compCanvas.height = height;
      const compCtx = compCanvas.getContext('2d');
      if (!compCtx) throw new Error('2D composite context unavailable');

      const paintComposite = (t: number) => {
        ctrl.renderAt(t);
        compCtx.clearRect(0, 0, width, height);
        compCtx.drawImage(glCanvas, 0, 0, width, height);
        compCtx.drawImage(hudCanvas, 0, 0, width, height);
      };

      const videoStream = compCanvas.captureStream(30);
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const exportCtx = new Ctx();
      if (exportCtx.state === 'suspended') {
        await exportCtx.resume();
      }
      const { left, right, sampleRate } = synthesizeEpisodeAudio(episode, 44100);
      const buf = exportCtx.createBuffer(2, left.length, sampleRate);
      buf.copyToChannel(new Float32Array(left), 0);
      buf.copyToChannel(new Float32Array(right), 1);

      const dest = exportCtx.createMediaStreamDestination();
      const src = exportCtx.createBufferSource();
      src.buffer = buf;
      src.connect(dest);

      const combinedStream = new MediaStream([
        ...videoStream.getVideoTracks(),
        ...dest.stream.getAudioTracks(),
      ]);

      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
          ? 'video/webm;codecs=vp8,opus'
          : 'video/webm';

      const recorder = new MediaRecorder(combinedStream, {
        mimeType,
        videoBitsPerSecond: 2_400_000,
        audioBitsPerSecond: 128_000,
      });

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      const stopped = new Promise<Blob>((resolve, reject) => {
        recorder.onerror = () => reject(new Error('MediaRecorder error'));
        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: mimeType });
          if (blob.size < 20_000) {
            reject(new Error('Aufnahme war leer oder zu klein.'));
          } else {
            resolve(blob);
          }
        };
      });

      paintComposite(0);
      recorder.start(500); // Emit chunks continuously so Chrome never drops tail frames
      src.start(0);

      const t0 = performance.now();
      await new Promise<void>((resolve) => {
        const renderStep = () => {
          const elapsed = (performance.now() - t0) / 1000;
          if (elapsed >= episode.durationSec) {
            paintComposite(episode.durationSec);
            setCurrentTime(episode.durationSec);
            resolve();
            return;
          }
          paintComposite(elapsed);
          setCurrentTime(elapsed);
          const pct = Math.min(99, Math.round((elapsed / episode.durationSec) * 100));
          setExportStatus(`Rendere 3D-Video & Stereo-Ton: ${pct}%`);
          requestAnimationFrame(renderStep);
        };
        requestAnimationFrame(renderStep);
      });

      // Flush final frame cleanly before stopping audio/recorder
      if (recorder.state === 'recording') {
        try {
          recorder.requestData();
        } catch {
          // ignore
        }
        recorder.stop();
      }
      const webmBlob = await stopped;
      try {
        src.stop();
      } catch {
        // already stopped
      }
      await exportCtx.close();

      setExportStatus('Wandle in geprüfte TikTok-MP4 (H.264 Main@4.0 + AAC) um...');
      const resp = await fetch('/api/video/mux-mp4', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Episode-Name': `tag-${String(episode.day).padStart(2, '0')}-${episode.id}`,
        },
        body: webmBlob,
      });

      if (resp.status === 413) {
        setExportStatus('Die aufgenommene Datei war zu groß für den Upload (Limit 32 MB). Bitte kürzere Szene testen.');
        return;
      }
      const contentType = resp.headers.get('content-type') ?? '';
      if (!resp.ok || !contentType.includes('video/mp4')) {
        let msg = 'MP4-Konvertierung fehlgeschlagen.';
        try {
          const errJson = (await resp.json()) as { error?: string };
          if (errJson.error) msg = errJson.error;
        } catch {
          // ignore
        }
        setExportStatus(`${msg} (Bitte erneut versuchen oder fertige Tag 01/02 MP4 laden.)`);
        return;
      }

      const expectedLen = Number(resp.headers.get('content-length') ?? '0');
      const mp4Blob = await resp.blob();
      const head = new Uint8Array(await mp4Blob.slice(0, 12).arrayBuffer());
      const boxType = String.fromCharCode(head[4], head[5], head[6], head[7]);
      if (
        mp4Blob.size < 40_000 ||
        (expectedLen > 0 && mp4Blob.size !== expectedLen) ||
        boxType !== 'ftyp'
      ) {
        setExportStatus('Export abgebrochen: erzeugte MP4-Datei war unvollständig.');
        return;
      }

      const url = URL.createObjectURL(mp4Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tag-${String(episode.day).padStart(2, '0')}-${episode.id}-3d-64s.mp4`;
      document.body.appendChild(a);
      a.click();
      window.setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(url);
      }, 60_000);
      setExportStatus(
        `Fertig! Geprüfte MP4 (${(mp4Blob.size / (1024 * 1024)).toFixed(1)} MB) wurde heruntergeladen.`
      );
    } catch {
      setExportStatus('Export fehlgeschlagen. Bitte Tab im Vordergrund lassen und erneut versuchen.');
    } finally {
      setIsExporting(false);
    }
  };

  const liveState = sampleEpisodeState(episode, currentTime);

  return (
    <div className="space-y-4">
      <div className="relative mx-auto w-full max-w-[330px] aspect-[9/16] bg-[#090D16] border border-[#E2E2DE] overflow-hidden">
        {/* Isolated WebGL 3D layer */}
        <canvas
          ref={webglCanvasRef}
          width={width}
          height={height}
          className="absolute inset-0 w-full h-full block"
          aria-label={`3D-WebGL-Vorschau für ${episode.title}`}
        />
        {/* Crisp overlaid 2D HUD canvas (no backdrop-filter) */}
        <canvas
          ref={hudCanvasRef}
          width={width}
          height={height}
          className="absolute inset-0 w-full h-full block pointer-events-none"
          aria-hidden="true"
        />
        {webglError && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#090D16]/90 p-5 text-center text-[13px] text-white">
            {webglError}
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="bg-white border border-[#E2E2DE] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] font-mono tabular-nums text-[#5F5F5B]">
          <span>
            {currentTime.toFixed(1)}s / {episode.durationSec.toFixed(1)}s · {liveState.stageLabel}
          </span>
          <span>
            {episode.hud.label}:{' '}
            {formatMetricWithUnit(liveState.metricValue, episode.hud.unit, episode.hud.decimals)}
          </span>
        </div>

        <input
          type="range"
          min={0}
          max={episode.durationSec}
          step={0.1}
          value={currentTime}
          onChange={(e) => handleScrub(Number(e.target.value))}
          aria-label="Videoposition"
          disabled={isExporting}
          className="w-full accent-[#1B3F8B] cursor-pointer"
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleTogglePlay}
            disabled={isExporting || Boolean(webglError)}
            className="inline-flex items-center gap-2 px-3.5 py-2 bg-[#1B3F8B] hover:bg-[#14306C] disabled:opacity-50 text-white text-[13px] font-medium rounded-sm cursor-pointer min-h-[40px]"
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            {isPlaying ? 'Pause' : '3D abspielen'}
          </button>

          <button
            type="button"
            onClick={() => handleScrub(0)}
            disabled={isExporting}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#E2E2DE] hover:border-[#111110] text-[13px] text-[#111110] rounded-sm cursor-pointer min-h-[40px]"
            aria-label="Zurücksetzen"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setIsMuted((m) => !m)}
            disabled={isExporting}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#E2E2DE] hover:border-[#111110] text-[13px] text-[#111110] rounded-sm cursor-pointer min-h-[40px]"
            aria-label={isMuted ? 'Ton einschalten' : 'Stummschalten'}
          >
            {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>

        <div className="pt-2 border-t border-[#E2E2DE] grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void handleExportVideo()}
            disabled={isExporting || Boolean(webglError)}
            className="inline-flex items-center justify-center gap-2 px-3 py-2 bg-[#111110] hover:bg-[#2A2A28] disabled:opacity-50 text-white text-[12.5px] font-medium rounded-sm cursor-pointer min-h-[40px]"
          >
            <Download className="w-4 h-4" />
            {isExporting ? 'Rendert 3D...' : '3D neu rendern (.MP4)'}
          </button>

          <button
            type="button"
            onClick={handleDownloadWav}
            disabled={isExporting}
            className="inline-flex items-center justify-center gap-2 px-3 py-2 border border-[#E2E2DE] hover:border-[#111110] text-[#111110] text-[12.5px] font-medium rounded-sm cursor-pointer min-h-[40px]"
          >
            <Download className="w-4 h-4" />
            Tonspur (.WAV)
          </button>
        </div>

        {exportStatus && (
          <p className="text-[12.5px] text-[#1B3F8B] font-medium">{exportStatus}</p>
        )}
      </div>
    </div>
  );
}
