import type { JanuaryEpisode } from '../types/videoStudio';
import { clamp, encodeStereoWav, lerp, sampleEpisodeState } from './januaryMath';

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

/**
 * Pure-TS stereo Schroeder feedback comb + allpass reverb network creating
 * realistic massive altitude / canyon / tunnel spatial ambience directly inside
 * the synthesized PCM buffer (zero external audio files!).
 */
function applyStereoCanyonReverb(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  wetMix: number
) {
  if (wetMix <= 0.01) return;
  const combDelaysMs = [29.7, 37.1, 41.1, 43.7];
  const scale = sampleRate / 1000;
  const n = left.length;

  const combBufsL = combDelaysMs.map((ms) => new Float32Array(Math.floor(ms * scale)));
  const combBufsR = combDelaysMs.map((ms) => new Float32Array(Math.floor((ms + 1.9) * scale)));
  const combIdxL = combBufsL.map(() => 0);
  const combIdxR = combBufsR.map(() => 0);
  const dampL = combBufsL.map(() => 0);
  const dampR = combBufsR.map(() => 0);

  const feedback = 0.72;
  const dampCoeff = 0.38;

  for (let i = 0; i < n; i++) {
    const inL = left[i];
    const inR = right[i];
    let sumL = 0;
    let sumR = 0;

    for (let c = 0; c < combBufsL.length; c++) {
      const bL = combBufsL[c];
      const iL = combIdxL[c];
      const yL = bL[iL];
      dampL[c] = yL * (1 - dampCoeff) + dampL[c] * dampCoeff;
      bL[iL] = inL + dampL[c] * feedback;
      combIdxL[c] = (iL + 1) % bL.length;
      sumL += yL;

      const bR = combBufsR[c];
      const iR = combIdxR[c];
      const yR = bR[iR];
      dampR[c] = yR * (1 - dampCoeff) + dampR[c] * dampCoeff;
      bR[iR] = inR + dampR[c] * feedback;
      combIdxR[c] = (iR + 1) % bR.length;
      sumR += yR;
    }

    left[i] = inL * (1 - wetMix * 0.45) + sumL * 0.25 * wetMix;
    right[i] = inR * (1 - wetMix * 0.45) + sumR * 0.25 * wetMix;
  }
}

/**
 * Upgraded v2 Cinematic Multi-Stage Stereo Audio Synthesizer (64s Creator Rewards).
 * Combines:
 *  - 3-layer velocity-modulated stereo wind (sub pressure + howling resonance + high air)
 *  - Turbulent dual-band water/ice flow with rapid bubbling modulation
 *  - Inharmonic FM metallic creaks (1 : 2.42 : 3.81) & resonant steel rings
 *  - Evolving 4-stage musical chord progression + rising Shepard tension sweep
 *  - Hollywood stage-transition sub-drop impacts (at 25%, 52%, 78%)
 *  - Brief air-vacuum silence dip right before Countdown 1 -> roaring Doppler dive -> Payoff
 *  - Built-in stereo canyon/tunnel Schroeder reverb + loud mobile mastering
 */
export function synthesizeEpisodeAudio(
  ep: JanuaryEpisode,
  sampleRate = 44100
): { left: Float32Array; right: Float32Array; sampleRate: number } {
  const totalSamples = Math.floor(ep.durationSec * sampleRate);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const randL = seededRand(ep.day * 977 + 13);
  const randR = seededRand(ep.day * 1301 + 29);

  // Pink & brown noise states for organic air/water texture
  let brownL = 0;
  let brownR = 0;
  let pinkL = 0;
  let pinkR = 0;
  let lpL = 0;
  let lpR = 0;
  let bp1L = 0;
  let bp2L = 0;
  let bp1R = 0;
  let bp2R = 0;
  let waterLpL = 0;
  let waterLpR = 0;

  let padPhase1 = 0;
  let padPhase2 = 0;
  let padPhase3 = 0;
  let arpPhase = 0;
  let creakPhase = 0;
  let shepardPhaseA = 0;
  let shepardPhaseB = 0;
  let divePhase = 0;
  let subPhase = 0;

  // Musical 4-stage chord progression multipliers (keeps 64s emotionally evolving!)
  const stageChordMul =
    ep.audio.mood === 'euphoric'
      ? [1.0, 1.122, 1.26, 1.498] // I - II - III - V bright lift
      : ep.audio.mood === 'arctic'
        ? [1.0, 1.189, 1.335, 1.498] // frosty minor -> lifted fourth
        : ep.audio.mood === 'cosmic'
          ? [1.0, 0.891, 1.189, 1.335] // deep space wonder
          : [1.0, 0.944, 0.841, 1.122]; // cinematic minor tension climb

  const chordIntervals =
    ep.audio.mood === 'euphoric'
      ? [1, 1.26, 1.5, 1.888]
      : ep.audio.mood === 'cosmic'
        ? [1, 1.5, 2.0, 3.0]
        : [1, 1.189, 1.498, 1.782];

  const beatSec = 60 / Math.max(85, ep.audio.tempoBpm);
  const dur = ep.durationSec;
  const stageMarks = [dur * 0.25, dur * 0.52, dur * 0.78];
  const countdownStart = dur * 0.825;
  const countdownDur = dur * 0.07;
  const dropStart = dur * 0.895;
  const payoffStart = dur * 0.95;

  let state = sampleEpisodeState(ep, 0);

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    if ((i & 127) === 0) {
      state = sampleEpisodeState(ep, t);
    }

    const { intensity, speedNorm, phase, stageNumber, payoffBurst } = state;

    // 1. Decorrelated Stereo Noise Generators
    const wL = randL();
    const wR = randR();
    pinkL = 0.95 * pinkL + 0.05 * wL;
    pinkR = 0.95 * pinkR + 0.05 * wR;
    brownL = clamp(brownL + wL * 0.045, -1, 1) * 0.992;
    brownR = clamp(brownR + wR * 0.045, -1, 1) * 0.992;

    // Brief dramatic vacuum silence dip right before countdown 1 -> release
    let vacDip = 1.0;
    if (t >= dropStart - 0.55 && t < dropStart) {
      const vu = (t - (dropStart - 0.55)) / 0.55;
      vacDip = lerp(1.0, 0.22, Math.sin(vu * Math.PI * 0.5));
    }

    // 2. 3-Layer Velocity-Modulated Stereo Wind
    const gust = 0.78 + 0.22 * Math.sin(t * 0.55 + Math.sin(t * 0.19) * 2.0);
    const windAlpha = clamp(0.014 + speedNorm * 0.085 + intensity * 0.045, 0.01, 0.26);
    lpL += windAlpha * (wL - lpL);
    lpR += windAlpha * (wR - lpR);

    // Resonant whistling bandpass wind howl (SVF approx)
    const fHowl = clamp(240 + intensity * 460 + gust * 180 + (phase === 'drop' ? 320 : 0), 160, 1800) / sampleRate;
    bp1L += fHowl * 4.5 * (wL - bp2L - 0.28 * bp1L);
    bp2L += fHowl * 4.5 * bp1L;
    bp1R += fHowl * 4.5 * (wR - bp2R - 0.28 * bp1R);
    bp2R += fHowl * 4.5 * bp1R;

    const wGain =
      ep.audio.windLevel *
      (0.09 + speedNorm * 0.26 + (phase === 'drop' ? 0.22 : 0)) *
      gust;
    let outL = (brownL * 0.42 + pinkL * 0.46 + lpL * 0.48 + bp1L * 0.24) * wGain * vacDip;
    let outR = (brownR * 0.42 + pinkR * 0.46 + lpR * 0.48 + bp1R * 0.24) * wGain * vacDip;

    // 3. Realistic Turbulent Water / Ice Flow
    if (ep.audio.waterLevel > 0) {
      const wa = clamp(0.08 + speedNorm * 0.24, 0.05, 0.42);
      waterLpL += wa * (wL - waterLpL);
      waterLpR += wa * (wR - waterLpR);
      const bubble = 0.65 + 0.35 * Math.sin(t * 11.2 + Math.sin(t * 4.3) * 2.5);
      const waterGain = ep.audio.waterLevel * (0.1 + speedNorm * 0.22) * bubble * vacDip;
      outL += (wL - waterLpL) * waterGain + pinkL * 0.14 * waterGain;
      outR += (wR - waterLpR) * waterGain + pinkR * 0.14 * waterGain;
    }

    // 4. Evolving 4-Stage Detuned Stereo Supersaw/Pad Score
    const rootHz = ep.audio.chordRootHz * stageChordMul[stageNumber - 1];
    padPhase1 += (2 * Math.PI * rootHz) / sampleRate;
    padPhase2 += (2 * Math.PI * rootHz * 1.006 * chordIntervals[1]) / sampleRate;
    padPhase3 += (2 * Math.PI * rootHz * 0.995 * chordIntervals[2]) / sampleRate;

    const padL = Math.sin(padPhase1) * 0.5 + Math.sin(padPhase2) * 0.3 + Math.sin(padPhase3) * 0.2;
    const padR = Math.sin(padPhase1 + 0.18) * 0.5 + Math.sin(padPhase2 - 0.15) * 0.3 + Math.sin(padPhase3 + 0.22) * 0.2;
    const padGain = (0.09 + intensity * 0.14) * ep.audio.subBassLevel * vacDip;

    // Rhythmic pulsing arpeggio accelerating per stage
    const arpSpeed = stageNumber >= 3 ? 0.25 : 0.5;
    const arpStep = beatSec * arpSpeed;
    const arpIdx = Math.floor(t / arpStep) % chordIntervals.length;
    const arpLocal = t % arpStep;
    const arpEnv = Math.exp(-arpLocal * (12 + stageNumber * 2));
    arpPhase += (2 * Math.PI * rootHz * 2 * chordIntervals[arpIdx]) / sampleRate;
    const arp = Math.sin(arpPhase) * arpEnv * (0.045 + intensity * 0.065) * vacDip;

    outL += padL * padGain + arp * 0.9;
    outR += padR * padGain + arp * 1.1;

    // 5. Rising Shepard-Like Tension Sweep in Stage 3 & Stage 4
    if (stageNumber >= 3 && phase !== 'payoff' && phase !== 'drop') {
      const sU = clamp((t / dur - 0.52) / 0.32, 0, 1);
      const sFreqA = 110 * Math.pow(2, (sU * 1.8) % 2);
      const sFreqB = 110 * Math.pow(2, (sU * 1.8 + 1.0) % 2);
      shepardPhaseA += (2 * Math.PI * sFreqA) / sampleRate;
      shepardPhaseB += (2 * Math.PI * sFreqB) / sampleRate;
      const shep = (Math.sin(shepardPhaseA) * 0.5 + Math.sin(shepardPhaseB) * 0.5) * 0.065 * sU * vacDip;
      outL += shep;
      outR += shep;
    }

    // 6. Physical Inharmonic Metallic Creaks (1 : 2.42 : 3.81)
    if (ep.audio.metalCreak > 0 && phase !== 'payoff') {
      const creakGate = Math.pow(Math.max(0, Math.sin(t * Math.PI * (0.45 + intensity * 0.55))), 10);
      if (creakGate > 0.01) {
        const baseC = 230 + intensity * 120 + Math.sin(t * 1.8) * 45;
        creakPhase += (2 * Math.PI * baseC) / sampleRate;
        const cSig =
          (Math.sin(creakPhase) * 0.45 +
            Math.sin(creakPhase * 2.42) * 0.35 +
            Math.sin(creakPhase * 3.81) * 0.2) *
          creakGate *
          ep.audio.metalCreak *
          0.085;
        outL += cSig * 0.85;
        outR += cSig * 1.15;
      }
    }

    // 7. Mechanical Ratchet Clicks (coaster lift / escalator / elevator)
    if (ep.audio.ratchetClicks > 0 && phase !== 'countdown' && phase !== 'payoff') {
      const rate = 2.2 + speedNorm * 6.5;
      const pt = (t * rate) % 1;
      if (pt < 0.04) {
        const env = Math.exp(-pt * 110);
        const clk = (Math.sin(pt * 2800) * 0.65 + wL * 0.35) * env * ep.audio.ratchetClicks * 0.14;
        outL += clk;
        outR += clk;
      }
    }

    // 8. Hollywood Stage Transition Sub-Boom Impacts (16s, 33s, 50s!)
    for (const mark of stageMarks) {
      const dt = t - mark;
      if (dt >= 0 && dt < 1.25) {
        const boomHz = 95 * Math.exp(-dt * 4.5) + 32;
        const boom = Math.sin(2 * Math.PI * boomHz * dt) * Math.exp(-dt * 2.2) * 0.42;
        const air = wL * Math.exp(-dt * 7.5) * 0.16;
        outL += boom + air;
        outR += boom + wR * Math.exp(-dt * 7.5) * 0.16;
      }
      // Subtle riser right before stage transition
      const pre = mark - t;
      if (pre > 0 && pre < 1.1) {
        const ru = 1 - pre / 1.1;
        outL += pinkL * ru * ru * 0.16;
        outR += pinkR * ru * ru * 0.16;
      }
    }

    // 9. Countdown 3 - 2 - 1 Heartbeat & Crisp Cue Beeps
    if (t >= countdownStart && t < dropStart) {
      const cu = ((t - countdownStart) / countdownDur) * 3;
      const localSec = (cu - Math.floor(cu)) * (countdownDur / 3);
      const stepIdx = Math.min(2, Math.floor(cu));
      const fBeep = stepIdx === 2 ? 1046 : 698;
      const beep = Math.sin(2 * Math.PI * fBeep * localSec) * Math.exp(-localSec * 12) * 0.18;
      const thump = Math.sin(2 * Math.PI * (82 * Math.exp(-localSec * 7) + 34) * localSec) * Math.exp(-localSec * 4.8) * 0.36;
      outL += beep + thump;
      outR += beep + thump;
    }

    // 10. Roaring Doppler Free-Fall Dive Whoosh
    if (t >= dropStart && t < payoffStart) {
      const du = (t - dropStart) / Math.max(0.1, payoffStart - dropStart);
      const diveHz = 420 * Math.pow(0.12, du);
      divePhase += (2 * Math.PI * diveHz) / sampleRate;
      subPhase += (2 * Math.PI * Math.max(34, diveHz * 0.32)) / sampleRate;
      const dGain = Math.sin(du * Math.PI) * 0.28;
      outL += (Math.sin(divePhase) * 0.42 + Math.sin(subPhase) * 0.58) * dGain;
      outR += (Math.sin(divePhase + 0.35) * 0.42 + Math.sin(subPhase) * 0.58) * dGain;
    }

    // 11. Multi-Layered Payoff Finale
    if (t >= payoffStart) {
      const pt = t - payoffStart;
      const pEnv = Math.exp(-pt * 1.9);
      if (ep.audio.payoffType === 'splash') {
        const crash = (wL * 0.55 + brownL * 0.45) * Math.exp(-pt * 1.45) * 0.62;
        const crashR = (wR * 0.55 + brownR * 0.45) * Math.exp(-pt * 1.45) * 0.62;
        const bubble =
          Math.sin(2 * Math.PI * (220 + Math.sin(pt * 28) * 145) * pt) *
          Math.exp(-pt * 3.1) *
          0.22;
        outL += crash + bubble;
        outR += crashR + bubble;
      } else if (ep.audio.payoffType === 'ice_burst') {
        const shatter = wL * Math.exp(-pt * 7.5) * 0.45;
        const chime =
          (Math.sin(2 * Math.PI * 1318 * pt) + Math.sin(2 * Math.PI * 1975 * pt) * 0.6) *
          Math.exp(-pt * 2.4) *
          0.16;
        outL += shatter + chime * 0.9;
        outR += wR * Math.exp(-pt * 7.5) * 0.45 + chime * 1.1;
      } else if (ep.audio.payoffType === 'spark') {
        const crackle = Math.abs(wL) > 0.7 ? wL * 0.45 : 0;
        const ring = Math.sin(2 * Math.PI * 840 * pt) * pEnv * 0.14;
        outL += (crackle * 0.7 + ring) * pEnv;
        outR += (wR * 0.3 + ring) * pEnv;
      } else if (ep.audio.payoffType === 'cosmic') {
        const bloom =
          (Math.sin(2 * Math.PI * 98 * pt) +
            Math.sin(2 * Math.PI * 147 * pt) * 0.7 +
            Math.sin(2 * Math.PI * 220 * pt) * 0.5) *
          pEnv *
          0.26;
        outL += bloom;
        outR += bloom;
      } else {
        const impactHz = 115 * Math.exp(-pt * 4.8) + 32;
        const boom = Math.sin(2 * Math.PI * impactHz * pt) * Math.exp(-pt * 1.8) * 0.55;
        const snap = wL * Math.exp(-pt * 12) * 0.25;
        outL += boom + snap;
        outR += boom + wR * Math.exp(-pt * 12) * 0.25;
      }
      const tail = clamp(1 - payoffBurst * 0.1, 0.3, 1);
      outL *= tail;
      outR *= tail;
    }

    // Smooth boundary fade
    let env = 1;
    if (t < 0.08) env = t / 0.08;
    else if (t > dur - 0.18) env = (dur - t) / 0.18;

    left[i] = outL * env;
    right[i] = outR * env;
  }

  // Apply lush spatial stereo canyon/skyhall reverb!
  const reverbWet =
    ep.environment === 'neon' || ep.environment === 'shaft' || ep.environment === 'space'
      ? 0.44
      : 0.32;
  applyStereoCanyonReverb(left, right, sampleRate, reverbWet);

  // Master stereo widening + warm soft-clip limiting for mobile-speaker loudness
  for (let i = 0; i < totalSamples; i++) {
    const mid = (left[i] + right[i]) * 0.5;
    const side = (left[i] - right[i]) * 0.5 * 1.18;
    left[i] = Math.tanh((mid + side) * 1.55) * 0.92;
    right[i] = Math.tanh((mid - side) * 1.55) * 0.92;
  }

  return { left, right, sampleRate };
}

export function renderEpisodeWavBytes(ep: JanuaryEpisode, sampleRate = 44100): Uint8Array {
  const { left, right } = synthesizeEpisodeAudio(ep, sampleRate);
  return encodeStereoWav(left, right, sampleRate);
}
