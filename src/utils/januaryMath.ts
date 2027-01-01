import type { EpisodeRuntimeState, JanuaryEpisode } from '../types/videoStudio';

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function easeInQuad(t: number): number {
  return t * t;
}

export function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/**
 * Pure deterministic 4-Stage Creator-Rewards (60s+) physics & HUD sampler.
 * Engineered to keep viewers past the 5s qualified-view mark AND hold
 * retention through 4 escalating stages past the 60-second monetization gate:
 *   - Stage 1 (0% – 25%):  Normal / Relatable entry + micro-thrill
 *   - Stage 2 (25% – 52%): Extrem / Lighting & FOV intensify
 *   - Stage 3 (52% – 78%): Unmöglich / Surreal height/steepness/speed
 *   - Stage 4 (78% – 100%): Peak -> 3-2-1 Countdown -> Free-Fall Plunge -> Payoff
 */
export function sampleEpisodeState(
  episode: JanuaryEpisode,
  timeSec: number
): EpisodeRuntimeState {
  const duration = Math.max(10, episode.durationSec);
  const clampedTime = clamp(timeSec, 0, duration);
  const progress = clampedTime / duration;

  // 4-Stage boundaries
  let stageNumber: 1 | 2 | 3 | 4 = 1;
  let stageLabel = 'STAGE 1 / 4 · NORMAL';
  if (progress >= 0.78) {
    stageNumber = 4;
    stageLabel = 'STAGE 4 / 4 · FINALE';
  } else if (progress >= 0.52) {
    stageNumber = 3;
    stageLabel = 'STAGE 3 / 4 · IMPOSSIBLE';
  } else if (progress >= 0.25) {
    stageNumber = 2;
    stageLabel = 'STAGE 2 / 4 · EXTREME';
  }

  // Stage transition flash pulse (brief cinematic hit on stage jumps!)
  let stageFlash = 0;
  for (const edge of [0.25, 0.52, 0.78]) {
    const dist = Math.abs(progress - edge);
    if (dist < 0.015) {
      stageFlash = Math.max(stageFlash, 1 - dist / 0.015);
    }
  }

  // Macro phase mapping
  let phase: EpisodeRuntimeState['phase'] = 'build';
  if (progress < 0.08) phase = 'hook';
  else if (progress < 0.78) phase = 'build';
  else if (progress < 0.825) phase = 'peak';
  else if (progress < 0.895) phase = 'countdown';
  else if (progress < 0.955) phase = 'drop';
  else phase = 'payoff';

  const { startValue, peakValue, endValue, curve } = episode.hud;
  let metricValue = startValue;
  let intensity = 0.2;
  let speedNorm = 0.22;
  let tiltAngleDeg = 0;

  if (curve === 'ascent_drop') {
    if (progress < 0.25) {
      const lin = progress / 0.25;
      const u = lerp(Math.pow(lin, 0.72), easeInOutCubic(lin), 0.35);
      metricValue = lerp(startValue, lerp(startValue, peakValue, 0.14), u);
      intensity = lerp(0.22, 0.38, u);
      speedNorm = lerp(0.32, 0.42, u);
      tiltAngleDeg = lerp(-12, -10, u);
    } else if (progress < 0.52) {
      const u = easeInOutCubic((progress - 0.25) / 0.27);
      metricValue = lerp(lerp(startValue, peakValue, 0.14), lerp(startValue, peakValue, 0.42), u);
      intensity = lerp(0.34, 0.62, u);
      speedNorm = lerp(0.32, 0.56, u);
      tiltAngleDeg = lerp(-8, -18, u);
    } else if (progress < 0.825) {
      const u = easeInOutCubic((progress - 0.52) / 0.305);
      metricValue = lerp(lerp(startValue, peakValue, 0.42), peakValue, u);
      intensity = lerp(0.62, 0.96, u);
      speedNorm = lerp(0.45, 0.64, u);
      tiltAngleDeg = lerp(-18, -28, u);
    } else if (progress < 0.895) {
      const wobble = Math.sin(clampedTime * 7) * 0.009;
      metricValue = peakValue * (1 + wobble);
      intensity = 0.98;
      speedNorm = 0.14;
      tiltAngleDeg = -30 + Math.sin(clampedTime * 4.5) * 3;
    } else if (progress < 0.96) {
      const u = (progress - 0.895) / 0.065; // 57.28s -> 61.44s: climb over -90° to 180° upside-down apex (60.1s) & begin back dive
      if (episode.day === 1) {
        metricValue =
          u < 0.68
            ? lerp(peakValue, 1085, easeOutCubic(u / 0.68))
            : lerp(1085, 860, easeInQuad((u - 0.68) / 0.32));
        intensity = 1.0;
        speedNorm = lerp(0.88, 0.96, Math.sin(u * Math.PI));
        tiltAngleDeg = lerp(-26, 205, easeInOutCubic(u));
      } else {
        metricValue = lerp(peakValue, endValue, easeInQuad(u));
        intensity = 1.0;
        speedNorm = lerp(0.72, 1.0, easeOutCubic(u));
        tiltAngleDeg = lerp(-26, 56, easeInQuad(u));
      }
    } else {
      const u = (progress - 0.96) / 0.04; // 61.44s -> 64.00s: vertical dive -> 360° nadir (63.1s, 58m) -> 185m coast
      if (episode.day === 1) {
        metricValue =
          u < 0.65
            ? lerp(860, 58, easeInQuad(u / 0.65))
            : lerp(58, endValue, easeOutCubic((u - 0.65) / 0.35));
        intensity = lerp(1.0, 0.72, u);
        speedNorm = lerp(1.0, 0.55, u);
        tiltAngleDeg = lerp(205, 360, easeInOutCubic(u));
      } else {
        metricValue = lerp(endValue, endValue * 0.92, u);
        intensity = lerp(1.0, 0.58, u);
        speedNorm = lerp(0.95, 0.35, easeOutCubic(u));
        tiltAngleDeg = lerp(52, 8, easeOutCubic(u));
      }
    }
  } else if (curve === 'steep_drop') {
    if (progress < 0.25) {
      const u = easeInOutCubic(progress / 0.25);
      metricValue = lerp(startValue, lerp(startValue, peakValue, 0.28), u);
      intensity = lerp(0.18, 0.38, u);
      speedNorm = lerp(0.28, 0.48, u);
      tiltAngleDeg = lerp(10, 22, u);
    } else if (progress < 0.52) {
      const u = easeInOutCubic((progress - 0.25) / 0.27);
      metricValue = lerp(lerp(startValue, peakValue, 0.28), lerp(startValue, peakValue, 0.65), u);
      intensity = lerp(0.38, 0.72, u);
      speedNorm = lerp(0.48, 0.74, u);
      tiltAngleDeg = lerp(22, 34, u);
    } else if (progress < 0.895) {
      const u = easeInOutCubic((progress - 0.52) / 0.375);
      metricValue = lerp(lerp(startValue, peakValue, 0.65), peakValue, u);
      intensity = lerp(0.72, 0.98, u);
      speedNorm = lerp(0.74, 0.96, u);
      tiltAngleDeg = lerp(34, 48, u);
    } else if (progress < 0.955) {
      metricValue = peakValue;
      intensity = 1.0;
      speedNorm = 1.0;
      tiltAngleDeg = 52 + Math.sin(clampedTime * 15) * 2.5;
    } else {
      const u = (progress - 0.955) / 0.045;
      metricValue = lerp(peakValue, endValue, easeOutCubic(u));
      intensity = lerp(1.0, 0.42, u);
      speedNorm = lerp(1.0, 0.16, easeOutCubic(u));
      tiltAngleDeg = lerp(42, 0, easeOutCubic(u));
    }
  } else if (curve === 'accel_loop') {
    if (progress < 0.94) {
      const u = easeInQuad(progress / 0.94);
      metricValue = lerp(startValue, peakValue, u);
      intensity = lerp(0.22, 1.0, u);
      speedNorm = lerp(0.28, 1.0, u);
      tiltAngleDeg = Math.sin(clampedTime * 1.6) * lerp(3, 18, u);
    } else {
      const u = (progress - 0.94) / 0.06;
      metricValue = lerp(peakValue, endValue, easeOutCubic(u));
      intensity = lerp(1.0, 0.65, u);
      speedNorm = lerp(1.0, 0.72, u);
      tiltAngleDeg = Math.sin(clampedTime * 4) * 6;
    }
  } else {
    // Bounce / bungee escalating multi-stage curve
    if (episode.sceneType === 'bungee') {
      if (progress < 0.12) {
        metricValue = startValue;
        intensity = 0.35;
        speedNorm = 0.12;
        tiltAngleDeg = -18;
      } else if (progress < 0.88) {
        const cycles = 4;
        const cu = ((progress - 0.12) / 0.76) * cycles;
        const idx = Math.floor(cu);
        const f = cu - idx;
        const depth = lerp(0.25, 0.99, (idx + 1) / cycles);
        const dropArc = Math.sin(f * Math.PI);
        metricValue = lerp(startValue, endValue, dropArc * depth);
        intensity = clamp(0.32 + (idx / cycles) * 0.58 + dropArc * 0.12, 0, 1);
        speedNorm = clamp(Math.abs(Math.cos(f * Math.PI)) * (0.4 + idx * 0.18), 0.15, 1);
        tiltAngleDeg = lerp(-16, 48, dropArc * depth);
      } else {
        const u = (progress - 0.88) / 0.12;
        const recoil = Math.abs(Math.sin(u * Math.PI * 2.5)) * Math.exp(-u * 1.3);
        metricValue = endValue + recoil * startValue * 0.4;
        intensity = lerp(1.0, 0.5, u);
        speedNorm = lerp(0.95, 0.25, u);
        tiltAngleDeg = Math.cos(u * Math.PI * 2.5) * 34 * Math.exp(-u * 0.9);
      }
    } else {
      const stages = [0.06, 0.22, 0.52, 1.0];
      const bounces = [0, 0.25, 0.52, 0.78, 1.0];
      let seg = 0;
      while (seg < bounces.length - 2 && progress > bounces[seg + 1]) seg++;
      const localU = clamp(
        (progress - bounces[seg]) / (bounces[seg + 1] - bounces[seg]),
        0,
        1
      );
      const arc = Math.sin(localU * Math.PI);
      metricValue = Math.max(startValue, arc * peakValue * stages[seg]);
      intensity = clamp(0.2 + seg * 0.22 + arc * 0.16, 0, 1);
      speedNorm = clamp(Math.abs(Math.cos(localU * Math.PI)) * (0.35 + seg * 0.2), 0.15, 1);
      tiltAngleDeg = Math.cos(localU * Math.PI) * (10 + seg * 5);
    }
  }

  let countdown: 3 | 2 | 1 | null = null;
  if (phase === 'countdown') {
    const cu = (progress - 0.825) / 0.07;
    if (cu < 0.34) countdown = 3;
    else if (cu < 0.68) countdown = 2;
    else countdown = 1;
  }

  let activeOverlay = episode.hookOverlay;
  let overlayOpacity = 1;
  if (progress < 0.12) {
    activeOverlay = episode.hookOverlay;
    overlayOpacity = progress < 0.02 ? progress / 0.02 : 1;
  } else if (progress < 0.25) {
    activeOverlay = 'STAGE 1: SO FAR SO GOOD...';
    overlayOpacity = 1;
  } else if (progress < 0.52) {
    activeOverlay = 'STAGE 2: GETTING EXTREME';
    overlayOpacity = progress < 0.28 ? (progress - 0.25) / 0.03 : 1;
  } else if (progress < 0.825) {
    activeOverlay = episode.escalationOverlay;
    overlayOpacity = progress < 0.55 ? (progress - 0.52) / 0.03 : 1;
  } else if (progress < 0.895) {
    activeOverlay = '';
    overlayOpacity = 0;
  } else if (episode.day === 1 && progress >= 0.968) {
    activeOverlay = 'SURVIVED THE 360°?!';
    overlayOpacity = progress < 0.978 ? (progress - 0.968) / 0.01 : 1;
  } else {
    activeOverlay = episode.payoffOverlay;
    overlayOpacity = progress < 0.91 ? (progress - 0.895) / 0.015 : 1;
  }

  const payoffBurst =
    progress >= 0.95 ? clamp((progress - 0.95) / 0.05, 0, 1) : 0;

  const cameraShake =
    (phase === 'drop'
      ? 0.95
      : phase === 'countdown'
        ? 0.42
        : phase === 'payoff'
          ? 1.0
          : 0.18 + intensity * 0.32) *
      Math.max(0.25, speedNorm) +
    (countdown === 1 ? 0.45 : 0);

  const motionBlur =
    phase === 'drop' ? clamp(speedNorm, 0.3, 1) : clamp(speedNorm * 0.45, 0, 0.5);

  // Dynamic wide-angle GoPro FOV widening from 64° -> 96° during plunge!
  const fovDeg =
    phase === 'drop'
      ? lerp(78, 96, speedNorm)
      : phase === 'countdown'
        ? lerp(76, 82, (progress - 0.825) / 0.07)
        : lerp(62, 80, intensity);

  const travelDist = clampedTime * (10 + speedNorm * 32) + easeInQuad(progress) * 380;

  return {
    timeSec: clampedTime,
    progress,
    phase,
    stageNumber,
    stageLabel,
    metricValue,
    intensity,
    speedNorm,
    tiltAngleDeg,
    fovDeg,
    cameraShake,
    motionBlur,
    countdown,
    activeOverlay,
    overlayOpacity,
    payoffBurst,
    stageFlash,
    travelDist,
  };
}

export function formatHudValue(value: number, decimals: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatMetricWithUnit(value: number, unit: string, decimals: number): string {
  const num = formatHudValue(value, decimals);
  return unit === '°' ? `${num}°` : `${num} ${unit}`;
}

export function encodeStereoWav(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): Uint8Array {
  const numFrames = Math.min(left.length, right.length);
  const numChannels = 2;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const l = clamp(left[i], -1, 1);
    const r = clamp(right[i], -1, 1);
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 4;
  }

  return new Uint8Array(buffer);
}

export function formatEpisodeCaptionPack(episode: JanuaryEpisode): string {
  return [
    `DAY ${String(episode.day).padStart(2, '0')} (${episode.dateLabel} · ${episode.postingSlot})`,
    `TITLE: ${episode.title}`,
    `DURATION: ${episode.durationSec}s (Creator Rewards Eligible >60s)`,
    `SUB-FORMAT: ${episode.subFormat}`,
    ``,
    `CAPTION:`,
    episode.caption,
    ``,
    `HASHTAGS: ${episode.hashtags.join(' ')}`,
    `SEO KEYWORDS: ${episode.seoKeywords.join(', ')}`,
    ``,
    `AUDIO PROFILE: ${episode.audio.label} — ${episode.audio.description}`,
    `AIGC NOTE: Enable "AI-generated content" in TikTok More Options before posting.`,
  ].join('\n');
}
