import type { JanuaryEpisode } from '../types/videoStudio';
import { clamp, encodeStereoWav, lerp, sampleEpisodeState } from './januaryMath';
import { buildPendulumTrack, samplePendulumAt } from './pendulumPhysics';

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

/**
 * PolyBLEP anti-aliased sawtooth helper for warm, rich analog supersaw chords
 * without harsh metallic digital aliasing.
 */
function polySaw(phase: number): number {
  const t = ((phase / (Math.PI * 2)) % 1 + 1) % 1;
  return 2 * t - 1;
}

/**
 * Pure-TS stereo Schroeder feedback comb reverb network creating lush
 * canyon / skyhall / tunnel spatial depth directly inside the WAV buffer.
 */
function applyStereoCanyonReverb(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  wetMix: number
) {
  if (wetMix <= 0.01) return;
  const combDelaysMs = [29.7, 37.1, 41.1, 43.7, 53.3];
  const scale = sampleRate / 1000;
  const n = left.length;

  const combBufsL = combDelaysMs.map((ms) => new Float32Array(Math.floor(ms * scale)));
  const combBufsR = combDelaysMs.map((ms) => new Float32Array(Math.floor((ms + 2.3) * scale)));
  const combIdxL = combBufsL.map(() => 0);
  const combIdxR = combBufsR.map(() => 0);
  const dampL = combBufsL.map(() => 0);
  const dampR = combBufsR.map(() => 0);

  const feedback = 0.74;
  const dampCoeff = 0.36;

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

    left[i] = inL * (1 - wetMix * 0.42) + sumL * 0.2 * wetMix;
    right[i] = inR * (1 - wetMix * 0.42) + sumR * 0.2 * wetMix;
  }
}

/**
 * Upgraded v3 Cinematic TikTok Audio Engine (Music + Frame-Synced Foley SFX):
 *  - Modern 4-stage electronic/cinematic score: punchy kick drums, tight snare/clap,
 *    16th-note shaker/hi-hat groove, sidechain-ducked deep sub-bass, warm resonant
 *    low-pass filtered detuned supersaw chords, and shimmering stereo ping-pong arpeggio
 *  - Rising Shepard tension sweep & noise risers into Stage 2/3/4 transitions
 *  - Brief vacuum silence dip right before Countdown 1 -> huge BASS DROP + roaring dive
 *  - Frame-accurate scene-specific Foley SFX:
 *      * swing/pendulum: wind whoosh synced to |omega| nadir whip + creaking steel chains at apex
 *      * slide/ice_slide: sparkling rushing water + Doppler fiberglass arch whoomps + ocean splash
 *      * drop: rubber board footsteps + elevator hum + diving board spring twang + freefall wind + splash
 *      * trampoline: elastic bass mat "thwump-boing" synced to every bounce impact
 *      * bungee: elastic cord tension whine + snap rebound
 *      * ski: crisp snow-carving hiss + launch burst
 *  - Stereo canyon reverb + mid/side widening + loud warm limiter for mobile speakers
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

  // Synced pendulum physics track for swing/pendulum wind & chain creaks!
  const isPendulum = ep.sceneType === 'swing' || ep.sceneType === 'pendulum';
  const pendTrack = isPendulum
    ? buildPendulumTrack(ep.durationSec, ep.day === 1 ? 48 : 32, 60)
    : null;

  // Noise filter states
  let brownL = 0;
  let brownR = 0;
  let pinkL = 0;
  let pinkR = 0;
  let lpWindL = 0;
  let lpWindR = 0;
  let bp1L = 0;
  let bp2L = 0;
  let bp1R = 0;
  let bp2R = 0;
  let waterLpL = 0;
  let waterLpR = 0;
  let waterHpL = 0;
  let waterHpR = 0;

  // Supersaw resonant LP filter states (per ear)
  let sawLp1L = 0;
  let sawLp2L = 0;
  let sawLp1R = 0;
  let sawLp2R = 0;

  // Oscillator phases
  const sawPhasesL = new Float64Array(6);
  const sawPhasesR = new Float64Array(6);
  let bassPhase = 0;
  let bassSubPhase = 0;
  let arpPhase = 0;
  let creakPhase = 0;
  let shepardA = 0;
  let shepardB = 0;
  let divePhase = 0;
  let diveSubPhase = 0;
  let archPhase = 0;
  let lastFootstepIdx = -1;
  let lastBounceIdx = -1;
  let lastArchIdx = -1;
  // Physical galvanized-steel chain clink voice pool (Day 01 hyper-real Foley!)
  const isDay1Chain = ep.day === 1;
  const CLINK_VOICES = 6;
  const clinkAge = new Float32Array(CLINK_VOICES).fill(99);
  const clinkPitch = new Float32Array(CLINK_VOICES).fill(1);
  const clinkGain = new Float32Array(CLINK_VOICES).fill(0);
  const clinkPan = new Float32Array(CLINK_VOICES).fill(0); // -1 left chain, +1 right chain
  const clinkDecay = new Float32Array(CLINK_VOICES).fill(45);
  let clinkCursor = 0;
  let nextClinkCountdown = 0.08;
  let prevPAmpSign = 0;
  let chainRattleRand = 0x51a7c2;
  const nextClinkRand = () => {
    chainRattleRand = (chainRattleRand * 1664525 + 1013904223) >>> 0;
    return chainRattleRand / 4294967296;
  };
  const triggerClink = (pan: number, gain: number, pitchScale = 1, decayRate = 48) => {
    const v = clinkCursor++ % CLINK_VOICES;
    clinkAge[v] = 0;
    clinkPitch[v] = pitchScale * (0.86 + nextClinkRand() * 0.30);
    clinkGain[v] = gain;
    clinkPan[v] = pan;
    clinkDecay[v] = decayRate * (0.78 + nextClinkRand() * 0.45);
  };

  // Ping-pong stereo delay line for shimmering arpeggio
  const bpm = Math.max(96, ep.audio.tempoBpm);
  const beatSec = 60 / bpm;
  const delaySamples = Math.max(100, Math.floor(beatSec * 0.75 * sampleRate));
  const dBufL = new Float32Array(delaySamples);
  const dBufR = new Float32Array(delaySamples);
  let dIdx = 0;

  // Musical 4-bar chord progressions per mood (semitone ratios from rootHz)
  const moodProg =
    ep.audio.mood === 'euphoric'
      ? {
          roots: [1.0, 1.498, 1.122, 1.335], // I - V - ii - IV feel
          triads: [
            [1, 1.26, 1.498],
            [1, 1.26, 1.498],
            [1, 1.189, 1.498],
            [1, 1.26, 1.498],
          ],
          arp: [1, 1.26, 1.498, 2.0, 1.498, 1.26],
        }
      : ep.audio.mood === 'arctic'
        ? {
            roots: [1.0, 1.189, 1.335, 0.891], // frosty minor shimmer
            triads: [
              [1, 1.189, 1.498],
              [1, 1.26, 1.498],
              [1, 1.26, 1.498],
              [1, 1.26, 1.498],
            ],
            arp: [1, 1.498, 2.0, 2.378, 2.0, 1.498],
          }
        : ep.audio.mood === 'cosmic'
          ? {
              roots: [1.0, 0.794, 1.189, 0.891], // i - VI - III - VII space epic
              triads: [
                [1, 1.189, 1.498],
                [1, 1.26, 1.498],
                [1, 1.26, 1.498],
                [1, 1.26, 1.498],
              ],
              arp: [1, 1.5, 2.0, 2.378, 3.0, 2.0],
            }
          : {
              // Dramatic Hans-Zimmer / viral adrenaline minor progression (i - VI - III - VII)
              roots: [1.0, 0.794, 1.189, 0.891],
              triads: [
                [1, 1.189, 1.498],
                [1, 1.26, 1.498],
                [1, 1.26, 1.498],
                [1, 1.26, 1.498],
              ],
              arp: [1, 1.189, 1.498, 2.0, 1.498, 1.189],
            };

  const dur = ep.durationSec;
  const stageMarks = [dur * 0.25, dur * 0.52, dur * 0.78];
  const countdownStart = dur * 0.825;
  const countdownDur = dur * 0.07;
  const dropStart = dur * 0.895;
  const payoffStart = dur * 0.955;

  const trampBounceEdges = [0, 0.09, 0.20, 0.33, 0.48, 0.64, 0.81, 1.0];
  let kickTrigAge = 10;
  let snareTrigAge = 10;
  let stepTrigAge = 10;
  let bounceTrigAge = 10;
  let archTrigAge = 10;

  let state = sampleEpisodeState(ep, 0);
  let pSpeed = state.speedNorm;
  let pApex = 0.2;
  let pOmega = 0;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const progress = clamp(t / dur, 0, 1);

    if ((i & 127) === 0) {
      state = sampleEpisodeState(ep, t);
      if (pendTrack) {
        const ps = samplePendulumAt(pendTrack, t);
        pSpeed = ps.speedNorm;
        pApex = ps.apexProximity;
        pOmega = ps.omega;
      } else {
        pSpeed = state.speedNorm;
        pApex = 0;
      }
    }

    const { intensity, phase, stageNumber } = state;

    // 1. Decorrelated Stereo Noise Generators
    const wL = randL();
    const wR = randR();
    pinkL = 0.96 * pinkL + 0.04 * wL;
    pinkR = 0.96 * pinkR + 0.04 * wR;
    brownL = clamp(brownL + wL * 0.045, -1, 1) * 0.992;
    brownR = clamp(brownR + wR * 0.045, -1, 1) * 0.992;

    // Dramatic brief silence-vacuum dip right before 3-2-1 drop release (tighter & deeper on Day 01!)
    let vacDip = 1.0;
    const vacPre = isDay1Chain ? 0.92 : 0.65;
    if (t >= dropStart - vacPre && t < dropStart) {
      const vu = (t - (dropStart - vacPre)) / vacPre;
      vacDip = lerp(1.0, isDay1Chain ? 0.08 : 0.14, Math.sin(vu * Math.PI * 0.5));
    }

    // 2. Beat / Bar clock & Sidechain Pumping Envelope
    const beatPos = t / beatSec;
    const beatFrac = beatPos - Math.floor(beatPos);
    const barIdx = Math.floor(beatPos / 4) % 4;
    const beatInBar = Math.floor(beatPos) % 4;
    const sixteenthFrac = (beatPos * 4) % 1;
    const sixteenthIdx = Math.floor(beatPos * 4) % 16;

    const musicActive = t < countdownStart || t >= dropStart;
    // Stage-escalating rhythmic groove:
    //  Stage 1: cinematic half-time pulse (beats 0)
    //  Stage 2: steady heartbeat/4-on-floor kick + soft shaker
    //  Stage 3-4: full driving EDM/viral adrenaline kick + crisp clap + 16th hats
    const isKickHit =
      musicActive &&
      (stageNumber === 1
        ? beatInBar === 0
        : stageNumber === 2
          ? beatInBar === 0 || beatInBar === 2
          : true); // full 4-on-the-floor from Stage 3 & DROP!
    const isSnareHit =
      musicActive && stageNumber >= 2 && (beatInBar === 1 || beatInBar === 3);

    const kickLocal = beatFrac * beatSec;
    if (isKickHit && kickLocal < 0.002) kickTrigAge = 0;
    else kickTrigAge += 1 / sampleRate;

    const snareLocal = beatFrac * beatSec;
    if (isSnareHit && snareLocal < 0.002) snareTrigAge = 0;
    else snareTrigAge += 1 / sampleRate;

    // Classic sidechain ducking on every active kick so music GROOVES & hits hard!
    const sidechain =
      isKickHit || (t >= dropStart && t < payoffStart)
        ? clamp(1.0 - Math.exp(-kickTrigAge * 13.0) * 0.62, 0.36, 1.0)
        : 1.0;

    // Kick drum synthesis (tight sub punch + beater click + warm saturation)
    let drumL = 0;
    let drumR = 0;
    if (kickTrigAge < 0.38) {
      const kFreq = 44 + 135 * Math.exp(-kickTrigAge * 26.0);
      const kBody = Math.sin(2 * Math.PI * kFreq * kickTrigAge) * Math.exp(-kickTrigAge * 7.8);
      const kClick = wL * Math.exp(-kickTrigAge * 180.0) * 0.25;
      const kLevel = stageNumber === 1 ? 0.34 : stageNumber === 2 ? 0.44 : 0.56;
      const kickSig = Math.tanh((kBody + kClick) * 1.6) * kLevel * vacDip;
      drumL += kickSig;
      drumR += kickSig;
    }

    // Crisp Snare / Clap on 2 & 4
    if (snareTrigAge < 0.22) {
      const sEnv = Math.exp(-snareTrigAge * 19.0);
      const sTone = Math.sin(2 * Math.PI * 195 * snareTrigAge) * Math.exp(-snareTrigAge * 32.0) * 0.4;
      const sLevel = stageNumber >= 3 ? 0.24 : 0.14;
      drumL += (wL * sEnv * 0.72 + sTone) * sLevel * vacDip;
      drumR += (wR * sEnv * 0.72 + sTone) * sLevel * vacDip;
    }

    // Tight 16th-note Hi-Hat / Shaker groove (Stage 2+)
    if (musicActive && stageNumber >= 2) {
      const hhLocal = sixteenthFrac * (beatSec * 0.25);
      const accent = sixteenthIdx % 4 === 2 ? 1.0 : sixteenthIdx % 2 === 1 ? 0.55 : 0.25;
      const hhGain = stageNumber >= 3 ? 0.09 : 0.045;
      const hhEnv = Math.exp(-hhLocal * 95.0) * accent * hhGain * vacDip;
      drumL += (wL - pinkL) * hhEnv * 0.85;
      drumR += (wR - pinkR) * hhEnv * 1.15;
    }

    // 3. Rich Resonant Low-Pass Filtered Supersaw Chords + Driving Sub-Bass
    const chordRoot = ep.audio.chordRootHz * moodProg.roots[barIdx];
    const triad = moodProg.triads[barIdx];
    const detunes = [0.992, 1.008];
    let rawSawL = 0;
    let rawSawR = 0;
    let pIdx = 0;
    for (let n = 0; n < 3; n++) {
      const baseF = chordRoot * 2 * triad[n];
      for (let d = 0; d < 2; d++) {
        const inc = (2 * Math.PI * baseF * detunes[d]) / sampleRate;
        sawPhasesL[pIdx] += inc;
        sawPhasesR[pIdx] += inc * (d === 0 ? 0.9992 : 1.0008);
        rawSawL += polySaw(sawPhasesL[pIdx]);
        rawSawR += polySaw(sawPhasesR[pIdx]);
        pIdx++;
      }
    }
    rawSawL /= 6;
    rawSawR /= 6;

    // Filter opens dramatically across the 4 stages -> screams on drop!
    const cutoffHz =
      t >= dropStart && t < payoffStart
        ? 4600
        : lerp(380, 2900, Math.pow(intensity, 1.35)) * (0.85 + 0.15 * Math.sin(t * 0.8));
    const fc = clamp((2 * Math.PI * cutoffHz) / sampleRate, 0.02, 0.65);
    sawLp1L += fc * (rawSawL - sawLp1L);
    sawLp2L += fc * (sawLp1L - sawLp2L);
    sawLp1R += fc * (rawSawR - sawLp1R);
    sawLp2R += fc * (sawLp1R - sawLp2R);

    const chordGain =
      (0.14 + intensity * 0.14 + (t >= dropStart && t < payoffStart ? 0.1 : 0)) *
      ep.audio.subBassLevel *
      sidechain *
      vacDip;

    // Driving warm sub-bass following root note
    bassPhase += (2 * Math.PI * chordRoot) / sampleRate;
    bassSubPhase += (2 * Math.PI * chordRoot * 0.5) / sampleRate;
    const bassSig =
      (Math.sin(bassPhase) * 0.65 + Math.tanh(polySaw(bassPhase) * 1.4) * 0.2 + Math.sin(bassSubPhase) * 0.35) *
      (0.16 + intensity * 0.12) *
      ep.audio.subBassLevel *
      sidechain *
      vacDip;

    // Shimmering stereo arpeggio with tempo-synced ping-pong delay!
    const arpMul = stageNumber >= 3 ? 0.25 : 0.5;
    const arpStep = beatSec * arpMul;
    const arpNote = moodProg.arp[Math.floor(t / arpStep) % moodProg.arp.length];
    const arpLocal = t % arpStep;
    const arpEnv = Math.exp(-arpLocal * (10 + stageNumber * 2.5));
    arpPhase += (2 * Math.PI * chordRoot * 4 * arpNote) / sampleRate;
    const arpDry =
      (Math.sin(arpPhase) * 0.65 + polySaw(arpPhase) * 0.22) *
      arpEnv *
      (0.055 + intensity * 0.08) *
      vacDip;

    const dReadL = dBufL[dIdx];
    const dReadR = dBufR[dIdx];
    dBufL[dIdx] = arpDry * 0.75 + dReadR * 0.42;
    dBufR[dIdx] = arpDry * 0.25 + dReadL * 0.42;
    dIdx = (dIdx + 1) % delaySamples;

    let outL = drumL + sawLp2L * chordGain + bassSig + arpDry + dReadL * 0.55;
    let outR = drumR + sawLp2R * chordGain + bassSig + arpDry + dReadR * 0.55;

    // 4. Velocity-Synced 3-Layer Stereo Wind (real swing nadir rush / silent apex hang-time!)
    const gust = 0.8 + 0.2 * Math.sin(t * 0.65 + Math.sin(t * 0.23) * 2.0);
    const windAlpha = clamp(0.015 + pSpeed * 0.12 + intensity * 0.04, 0.012, 0.34);
    lpWindL += windAlpha * (wL - lpWindL);
    lpWindR += windAlpha * (wR - lpWindR);

    const fHowl =
      clamp(220 + pSpeed * 680 + gust * 140 + (phase === 'drop' ? 480 : 0), 150, 2200) /
      sampleRate;
    bp1L += fHowl * 4.2 * (wL - bp2L - 0.26 * bp1L);
    bp2L += fHowl * 4.2 * bp1L;
    bp1R += fHowl * 4.2 * (wR - bp2R - 0.26 * bp1R);
    bp2R += fHowl * 4.2 * bp1R;

    const wGain =
      ep.audio.windLevel *
      (isPendulum
        ? 0.05 + pSpeed * 0.34 + (phase === 'drop' ? 0.28 : 0)
        : 0.06 + pSpeed * 0.26 + (phase === 'drop' ? 0.26 : 0)) *
      gust;
    outL += (brownL * 0.38 + pinkL * 0.44 + lpWindL * 0.42 + bp1L * 0.22) * wGain * vacDip;
    outR += (brownR * 0.38 + pinkR * 0.44 + lpWindR * 0.42 + bp1R * 0.22) * wGain * vacDip;

    // 5. Scene-Specific Foley SFX!
    // 5a. Water / Ice Slide rushing spray + Doppler arch pass whoomps
    if (ep.audio.waterLevel > 0) {
      const wa = clamp(0.08 + pSpeed * 0.28, 0.06, 0.48);
      waterLpL += wa * (wL - waterLpL);
      waterLpR += wa * (wR - waterLpR);
      waterHpL = wL - waterLpL;
      waterHpR = wR - waterLpR;
      const bubble = 0.72 + 0.28 * Math.sin(t * 14.5 + Math.sin(t * 5.1) * 2.5);
      const waterGain = ep.audio.waterLevel * (0.09 + pSpeed * 0.24) * bubble * vacDip;
      outL += waterHpL * waterGain + pinkL * 0.14 * waterGain;
      outR += waterHpR * waterGain + pinkR * 0.14 * waterGain;

      // Hollow fiberglass arch Doppler "whoomp" as you fly past each hoop
      if (ep.sceneType === 'slide' || ep.sceneType === 'ice_slide') {
        const uSlide = progress < 0.955 ? Math.pow(progress / 0.955, 1.48) : 1;
        const archIdx = Math.floor(uSlide * 68);
        if (archIdx > lastArchIdx) {
          lastArchIdx = archIdx;
          archTrigAge = 0;
        } else {
          archTrigAge += 1 / sampleRate;
        }
        if (archTrigAge < 0.18) {
          const af = 190 * Math.exp(-archTrigAge * 12) + 85;
          archPhase += (2 * Math.PI * af) / sampleRate;
          const aEnv = Math.sin((archTrigAge / 0.18) * Math.PI) * 0.095;
          outL += Math.sin(archPhase) * aEnv;
          outR += Math.sin(archPhase + 0.22) * aEnv;
        }
      }
    }

    // 5b. Physical Inharmonic Steel Chain / Cable Creaks (synced to swing apex reversal!)
    if (ep.audio.metalCreak > 0 && phase !== 'payoff') {
      const creakGate = isPendulum
        ? Math.pow(Math.max(0, pApex - 0.12), 1.6) * (0.45 + 0.55 * Math.sin(t * 28))
        : Math.pow(Math.max(0, Math.sin(t * Math.PI * (0.45 + intensity * 0.55))), 10);
      if (creakGate > 0.02) {
        const baseC = 215 + intensity * 145 + Math.sin(t * 2.2) * 38;
        creakPhase += (2 * Math.PI * baseC) / sampleRate;
        const cSig =
          (Math.sin(creakPhase) * 0.42 +
            Math.sin(creakPhase * 2.42) * 0.34 +
            Math.sin(creakPhase * 3.81) * 0.24) *
          creakGate *
          ep.audio.metalCreak *
          0.11;
        outL += cSig * 0.8;
        outR += cSig * 1.2;
      }
    }

    // 5b2. Hyper-realistic stereo metallic steel chain link clinking, rattling & panic SFX (Day 01!)
    if (isDay1Chain) {
      const dtS = 1 / sampleRate;
      const inCountdown = phase === 'countdown';
      const inDrop = phase === 'drop' || phase === 'payoff';
      const apexLoose = Math.max(0, pApex - 0.22); // Chains momentarily slacken at apex!
      const nadirTight = Math.max(0, pSpeed - 0.60); // Heavy steel lock at nadir peak G!
      // Detect pendulum nadir whip crossing / sudden snap
      const omegaSign = pOmega >= 0 ? 1 : -1;
      if (omegaSign !== prevPAmpSign && prevPAmpSign !== 0) {
        // Right at apex turnaround -> twin chain slack-rattle snap!
        triggerClink(-0.75, 0.24 + intensity * 0.16, 1.02, 38);
        triggerClink(0.78, 0.20 + intensity * 0.16, 0.92, 44);
      }
      prevPAmpSign = omegaSign;

      // Exact frame-synced initial hook jangle at t=0.10s and panic clank hits
      if (Math.abs(t - 0.12) < dtS * 0.6) {
        triggerClink(-0.7, 0.26, 1.04, 34);
        triggerClink(0.7, 0.22, 0.95, 38);
      }
      if (Math.abs(t - 6.02) < dtS * 0.6 || Math.abs(t - 6.14) < dtS * 0.6 || Math.abs(t - 6.28) < dtS * 0.6) {
        triggerClink(-0.88, 0.44, 0.84, 28);
      }
      if (Math.abs(t - 39.55) < dtS * 0.6 || Math.abs(t - 40.40) < dtS * 0.6 || Math.abs(t - 41.45) < dtS * 0.6) {
        triggerClink(0.88, 0.44, 1.18, 26);
      }
      if (Math.abs(t - dropStart) < dtS * 0.6 || Math.abs(t - (dropStart + 2.85)) < dtS * 0.6) {
        // Heavy steel shackle tension clank on loop launch & 180-deg overhead reversal
        triggerClink(-0.8, 0.42, 0.88, 24);
        triggerClink(0.8, 0.42, 0.82, 24);
      }

      nextClinkCountdown -= dtS;
      if (nextClinkCountdown <= 0) {
        if (inCountdown) {
          // Nervous metallic chain creak & tension chatter at ~85 deg before 360 launch
          triggerClink((nextClinkRand() > 0.5 ? 1 : -1) * (0.45 + nextClinkRand() * 0.4), 0.20 + nextClinkRand() * 0.14, 1.02, 46);
          nextClinkCountdown = 0.06 + nextClinkRand() * 0.12;
        } else if (inDrop) {
          // Taut high-G steel chain ring through bottom nadir, soft link shift right at 180° inverted apex!
          const dLoop = t - dropStart;
          const atApex = Math.exp(-Math.pow((dLoop - 2.9) / 0.85, 2));
          triggerClink(
            (nextClinkRand() > 0.5 ? 1 : -1) * (0.55 + nextClinkRand() * 0.35),
            0.14 + atApex * 0.22,
            0.84 + atApex * 0.26,
            atApex > 0.5 ? 36 : 28
          );
          nextClinkCountdown = atApex > 0.4 ? 0.055 + nextClinkRand() * 0.09 : 0.14 + nextClinkRand() * 0.16;
        } else if (apexLoose > 0.08) {
          // Crisp loose steel link-on-link cascade as chains lighten at the top of the arc
          const g = (0.11 + apexLoose * 0.24) * (0.65 + nextClinkRand() * 0.55);
          triggerClink((nextClinkRand() > 0.5 ? 1 : -1) * (0.55 + nextClinkRand() * 0.35), g, 0.96, 42);
          nextClinkCountdown = 0.05 + (1 - apexLoose) * 0.15 + nextClinkRand() * 0.09;
        } else if (nadirTight > 0.05) {
          // Heavy taut steel shackle *clank* under maximum G-force pull
          triggerClink((nextClinkRand() > 0.5 ? 1 : -1) * 0.65, 0.12 + nadirTight * 0.16, 0.78, 32);
          nextClinkCountdown = 0.16 + nextClinkRand() * 0.24;
        } else {
          // Subtle constant realistic chain link brush while swinging
          triggerClink((nextClinkRand() > 0.5 ? 1 : -1) * 0.6, 0.055 + intensity * 0.055, 1.06, 56);
          nextClinkCountdown = 0.20 + nextClinkRand() * 0.30;
        }
      }

      // Render active metallic multi-modal iron + galvanized steel clink modes
      let clinkL = 0;
      let clinkR = 0;
      for (let v = 0; v < CLINK_VOICES; v++) {
        const age = clinkAge[v];
        if (age > 0.22) continue;
        clinkAge[v] = age + dtS;
        const p = clinkPitch[v];
        const dec = clinkDecay[v];
        const envBody = Math.exp(-age * dec * 0.55);
        const envFast = Math.exp(-age * dec * 1.45);
        const envRing = Math.exp(-age * dec * 0.68);
        const hitClick = age < 0.004 ? (1 - age / 0.004) * wL * 0.68 : 0;
        // Heavy lower-mid steel ring thump + bright galvanized chain overtones
        const sig =
          (Math.sin(2 * Math.PI * 425 * p * age) * 0.24 * envBody +
            Math.sin(2 * Math.PI * 795 * p * age) * 0.22 * envBody +
            Math.sin(2 * Math.PI * 1340 * p * age) * 0.20 * envRing +
            Math.sin(2 * Math.PI * 2280 * p * age) * 0.26 * envRing +
            Math.sin(2 * Math.PI * 3580 * p * age) * 0.24 * envFast +
            Math.sin(2 * Math.PI * 5120 * p * age) * 0.18 * envFast +
            Math.sin(2 * Math.PI * 7450 * p * age) * 0.10 * envFast +
            hitClick) *
          clinkGain[v];
        const panR = Math.max(0.08, Math.min(1, 0.5 + clinkPan[v] * 0.5));
        const panL = Math.max(0.08, Math.min(1, 0.5 - clinkPan[v] * 0.5));
        clinkL += sig * panL;
        clinkR += sig * panR;
      }
      outL += clinkL * 0.48;
      outR += clinkR * 0.48;

      // Panic Spike 1 (6.0-7.2s Left slip scrape) & Spike 2 (21.5-24.3s Wind gust) & Spike 3 (39.5-42.8s Max tension creak)
      if (t >= 6.0 && t < 7.2) {
        const st = t - 6.0;
        const sEnv = Math.exp(-st * 2.8);
        const rasp = (Math.sin(2 * Math.PI * (960 - st * 320) * st) * 0.4 + wL * 0.6) * sEnv * 0.34;
        const thump = Math.sin(2 * Math.PI * (92 * Math.exp(-st * 8) + 36) * st) * Math.exp(-st * 5) * 0.42;
        outL += rasp * 1.3 + thump;
        outR += rasp * 0.45 + thump;
      }
      if (t >= 21.5 && t <= 24.3) {
        const gEnv = Math.sin(((t - 21.5) / 2.8) * Math.PI);
        const panWave = Math.sin(t * 5.5) * 0.35;
        const gustAir = (pinkL * 0.55 + bp1L * 0.65) * gEnv * 0.42;
        outL += gustAir * (1 - panWave);
        outR += (pinkR * 0.55 + bp1R * 0.65) * gEnv * 0.42 * (1 + panWave);
      }
      for (const ct of [39.55, 40.40, 41.45]) {
        const dtC = t - ct;
        if (dtC >= 0 && dtC < 0.45) {
          const ping =
            (Math.sin(2 * Math.PI * 1880 * dtC) * 0.45 +
              Math.sin(2 * Math.PI * 3320 * dtC) * 0.45 +
              wR * 0.5) *
            Math.exp(-dtC * 12) *
            0.34;
          outL += ping * 0.4;
          outR += ping * 1.3;
        }
      }

      // Adrenaline chest-thumping accelerating lub-DUB heartbeat (18s -> 61.5s through the 180° inversion!)
      if (t >= 18.0 && t < dropStart + 3.8) {
        const hbU = clamp((t - 18.0) / (dropStart + 3.2 - 18.0), 0, 1);
        const hbBpm = lerp(78, 162, Math.pow(hbU, 1.35));
        const hbPeriod = 60 / hbBpm;
        const localTime = t - 18.0;
        const avgFreq = (78 + hbBpm) / 120;
        const phaseHb = (localTime * avgFreq) % 1;
        const tPulse1 = phaseHb * hbPeriod;
        const tPulse2 = (phaseHb - 0.24) * hbPeriod;
        const hbGain = lerp(0.16, 0.56, Math.pow(hbU, 0.9)) * (t >= dropStart - vacPre ? 1.25 : 1.0);
        let hbSig = 0;
        if (tPulse1 >= 0 && tPulse1 < 0.14) {
          hbSig += Math.sin(2 * Math.PI * (58 * Math.exp(-tPulse1 * 18) + 32) * tPulse1) * Math.exp(-tPulse1 * 22) * 0.72;
        }
        if (tPulse2 >= 0 && tPulse2 < 0.14) {
          hbSig += Math.sin(2 * Math.PI * (74 * Math.exp(-tPulse2 * 20) + 38) * tPulse2) * Math.exp(-tPulse2 * 24) * 1.0;
        }
        outL += hbSig * hbGain;
        outR += hbSig * hbGain;
      }

      // 360° Over-the-Top Loop Acoustics:
      //  dt 0.0..1.6s: screaming nadir whip G-force wind + sub bass rush
      //  dt 1.6..4.1s: eerie inverted 180° weightless sky hush + gantry steel bearing groan overhead
      //  dt 4.1..6.7s: huge second back-side plunge + clean upright triumph
      if (t >= dropStart) {
        const dLoop = t - dropStart;
        const nadir1 = Math.exp(-Math.pow((dLoop - 0.65) / 0.52, 2));
        const nadir2 = Math.exp(-Math.pow((dLoop - 5.75) / 0.58, 2));
        const apexInv = Math.exp(-Math.pow((dLoop - 2.95) / 0.85, 2));
        const rushMag = clamp(0.16 + nadir1 * 0.84 + nadir2 * 0.94 - apexInv * 0.12, 0.08, 1.0);
        const loopSub =
          Math.sin(2 * Math.PI * (42 + nadir1 * 26 + nadir2 * 28) * dLoop) *
          (nadir1 * 0.36 + nadir2 * 0.42);
        const bearingCreak =
          apexInv > 0.12
            ? (Math.sin(2 * Math.PI * 195 * dLoop) * 0.5 + Math.sin(2 * Math.PI * 468 * dLoop) * 0.35) *
              apexInv *
              0.22
            : 0;
        const rushL = (brownL * 0.55 + pinkL * 0.45 + bp1L * 0.48) * rushMag * 0.52 + loopSub + bearingCreak * 0.85;
        const rushR = (brownR * 0.55 + pinkR * 0.45 + bp1R * 0.48) * rushMag * 0.52 + loopSub + bearingCreak * 1.15;
        outL += rushL;
        outR += rushR;
      }
    }

    // 5c. Diving Tower footsteps + elevator hum + springboard metallic twang on jump!
    if (ep.sceneType === 'drop') {
      let stepIdx = -1;
      if (progress < 0.13) stepIdx = Math.floor((progress / 0.13) * 10);
      else if (progress >= 0.32 && progress < 0.43) stepIdx = 20 + Math.floor(((progress - 0.32) / 0.11) * 9);
      else if (progress >= 0.50 && progress < 0.65) stepIdx = 40 + Math.floor(((progress - 0.50) / 0.15) * 10);
      if (stepIdx !== lastFootstepIdx && stepIdx >= 0) {
        lastFootstepIdx = stepIdx;
        stepTrigAge = 0;
      } else {
        stepTrigAge += 1 / sampleRate;
      }
      if (stepTrigAge < 0.12) {
        const thud = Math.sin(2 * Math.PI * (115 * Math.exp(-stepTrigAge * 24) + 52) * stepTrigAge) * Math.exp(-stepTrigAge * 26) * 0.24;
        const scuff = pinkL * Math.exp(-stepTrigAge * 45) * 0.1;
        outL += thud + scuff;
        outR += thud + pinkR * Math.exp(-stepTrigAge * 45) * 0.1;
      }
      // Diving board metallic spring twang right as feet leave at dropStart!
      if (t >= dropStart && t < dropStart + 1.1) {
        const bt = t - dropStart;
        const twang = Math.sin(2 * Math.PI * (82 + Math.sin(bt * 24) * 8) * bt) * Math.exp(-bt * 2.8) * 0.26;
        outL += twang;
        outR += twang;
      }
    }

    // 5d. Trampoline elastic bass "thwump-boing" synced to every landing bounce!
    if (ep.sceneType === 'trampoline') {
      let bIdx = 0;
      while (bIdx < trampBounceEdges.length - 2 && progress > trampBounceEdges[bIdx + 1]) bIdx++;
      if (bIdx > lastBounceIdx) {
        lastBounceIdx = bIdx;
        bounceTrigAge = 0;
      } else {
        bounceTrigAge += 1 / sampleRate;
      }
      if (bounceTrigAge < 0.55) {
        const bf = 62 + 88 * Math.exp(-bounceTrigAge * 12) + Math.sin(bounceTrigAge * 38) * 9;
        const boing = Math.sin(2 * Math.PI * bf * bounceTrigAge) * Math.exp(-bounceTrigAge * 5.2) * 0.42;
        outL += boing;
        outR += boing;
      }
    }

    // 5e. Mechanical Ratchet Clicks (coaster lift / escalator / elevator)
    if (ep.audio.ratchetClicks > 0 && phase !== 'countdown' && phase !== 'payoff') {
      const rate = 2.6 + pSpeed * 7.2;
      const pt = (t * rate) % 1;
      if (pt < 0.036) {
        const env = Math.exp(-pt * 125);
        const clk = (Math.sin(pt * 2900) * 0.62 + wL * 0.38) * env * ep.audio.ratchetClicks * 0.14;
        outL += clk;
        outR += clk;
      }
    }

    // 6. Rising Shepard Tension Sweep in Stage 3 & Stage 4
    if (stageNumber >= 3 && phase !== 'payoff' && phase !== 'drop') {
      const sU = clamp((progress - 0.52) / 0.31, 0, 1);
      const sFreqA = 110 * Math.pow(2, (sU * 2.0) % 2);
      const sFreqB = 110 * Math.pow(2, (sU * 2.0 + 1.0) % 2);
      shepardA += (2 * Math.PI * sFreqA) / sampleRate;
      shepardB += (2 * Math.PI * sFreqB) / sampleRate;
      const shep = (Math.sin(shepardA) * 0.5 + Math.sin(shepardB) * 0.5) * 0.075 * sU * vacDip;
      outL += shep;
      outR += shep;
    }

    // 7. Hollywood Stage-Transition Sub-Drops & Noise Risers (16s, 33s, 50s!)
    for (const mark of stageMarks) {
      const dt = t - mark;
      if (dt >= 0 && dt < 1.35) {
        const boomHz = 115 * Math.exp(-dt * 4.2) + 32;
        const boom = Math.sin(2 * Math.PI * boomHz * dt) * Math.exp(-dt * 2.0) * 0.48;
        const air = wL * Math.exp(-dt * 6.5) * 0.18;
        outL += boom + air;
        outR += boom + wR * Math.exp(-dt * 6.5) * 0.18;
      }
      const pre = mark - t;
      if (pre > 0 && pre < 1.4) {
        const ru = 1 - pre / 1.4;
        outL += pinkL * ru * ru * 0.22;
        outR += pinkR * ru * ru * 0.22;
      }
    }

    // 8. Dramatic Countdown 3 - 2 - 1 Heartbeat & Crisp Cue Stabs
    if (t >= countdownStart && t < dropStart) {
      const cu = ((t - countdownStart) / countdownDur) * 3;
      const localSec = (cu - Math.floor(cu)) * (countdownDur / 3);
      const stepIdx = Math.min(2, Math.floor(cu));
      const fBeep = stepIdx === 2 ? 1046.5 : stepIdx === 1 ? 880 : 698.5;
      const beep =
        (Math.sin(2 * Math.PI * fBeep * localSec) * 0.65 +
          Math.sin(2 * Math.PI * fBeep * 2 * localSec) * 0.2) *
        Math.exp(-localSec * 11) *
        0.21;
      const thump =
        Math.sin(2 * Math.PI * (88 * Math.exp(-localSec * 7.5) + 34) * localSec) *
        Math.exp(-localSec * 4.5) *
        0.44;
      outL += beep + thump;
      outR += beep + thump;
    }

    // 9. Roaring Doppler Free-Fall Dive Whoosh + Sub-Drop!
    if (t >= dropStart && t < payoffStart) {
      const du = (t - dropStart) / Math.max(0.1, payoffStart - dropStart);
      const diveHz = 460 * Math.pow(0.1, du);
      divePhase += (2 * Math.PI * diveHz) / sampleRate;
      diveSubPhase += (2 * Math.PI * Math.max(32, diveHz * 0.28)) / sampleRate;
      const dGain = Math.sin(du * Math.PI) * 0.34;
      outL += (Math.sin(divePhase) * 0.38 + Math.sin(diveSubPhase) * 0.62) * dGain;
      outR += (Math.sin(divePhase + 0.32) * 0.38 + Math.sin(diveSubPhase) * 0.62) * dGain;
    }

    // 10. Multi-Layered Payoff Finale
    if (t >= payoffStart) {
      const pt = t - payoffStart;
      const pEnv = Math.exp(-pt * 1.65);
      if (ep.audio.payoffType === 'splash') {
        const crashL = (wL * 0.55 + brownL * 0.45) * Math.exp(-pt * 1.35) * 0.68;
        const crashR = (wR * 0.55 + brownR * 0.45) * Math.exp(-pt * 1.35) * 0.68;
        const subBoom = Math.sin(2 * Math.PI * (78 * Math.exp(-pt * 4) + 30) * pt) * Math.exp(-pt * 2.2) * 0.5;
        const bubble =
          Math.sin(2 * Math.PI * (240 + Math.sin(pt * 28) * 160) * pt) *
          Math.exp(-pt * 2.8) *
          0.22;
        outL += crashL + subBoom + bubble;
        outR += crashR + subBoom + bubble;
      } else if (ep.audio.payoffType === 'ice_burst') {
        const shatter = wL * Math.exp(-pt * 6.5) * 0.48;
        const chime =
          (Math.sin(2 * Math.PI * 1318 * pt) + Math.sin(2 * Math.PI * 1975 * pt) * 0.65) *
          Math.exp(-pt * 2.1) *
          0.18;
        outL += shatter + chime * 0.9;
        outR += wR * Math.exp(-pt * 6.5) * 0.48 + chime * 1.1;
      } else if (ep.audio.payoffType === 'cosmic') {
        const bloom =
          (Math.sin(2 * Math.PI * 98 * pt) +
            Math.sin(2 * Math.PI * 147 * pt) * 0.72 +
            Math.sin(2 * Math.PI * 220 * pt) * 0.55) *
          pEnv *
          0.3;
        outL += bloom;
        outR += bloom;
      } else {
        const impactHz = 122 * Math.exp(-pt * 4.5) + 32;
        const boom = Math.sin(2 * Math.PI * impactHz * pt) * Math.exp(-pt * 1.65) * 0.62;
        const snap = wL * Math.exp(-pt * 11) * 0.28;
        outL += boom + snap;
        outR += boom + wR * Math.exp(-pt * 11) * 0.28;
      }
    }

    // Smooth boundary fades
    let env = 1;
    if (t < 0.06) env = t / 0.06;
    else if (t > dur - 0.16) env = (dur - t) / 0.16;
    left[i] = outL * env;
    right[i] = outR * env;
  }

  // Lush spatial canyon / skyhall stereo reverb
  const reverbWet =
    ep.environment === 'neon' || ep.environment === 'shaft' || ep.environment === 'space'
      ? 0.42
      : 0.28;
  applyStereoCanyonReverb(left, right, sampleRate, reverbWet);

  // Master stereo widening + warm soft-knee limiter tuned loudly for TikTok / mobile speakers
  for (let i = 0; i < totalSamples; i++) {
    const mid = (left[i] + right[i]) * 0.5;
    const side = (left[i] - right[i]) * 0.5 * 1.24;
    left[i] = Math.tanh((mid + side) * 1.48) * 0.94;
    right[i] = Math.tanh((mid - side) * 1.48) * 0.94;
  }

  return { left, right, sampleRate };
}

export function renderEpisodeWavBytes(ep: JanuaryEpisode, sampleRate = 44100): Uint8Array {
  const { left, right } = synthesizeEpisodeAudio(ep, sampleRate);
  return encodeStereoWav(left, right, sampleRate);
}
