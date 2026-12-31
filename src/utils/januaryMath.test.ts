import assert from 'node:assert/strict';
import test from 'node:test';
import { JANUARY_EPISODES_1_14, JANUARY_SCALE_PLAN_15_31 } from '../data/januaryEpisodes.ts';
import { renderEpisodeWavBytes } from './audioSynth.ts';
import {
  encodeStereoWav,
  formatHudValue,
  formatMetricWithUnit,
  sampleEpisodeState,
} from './januaryMath.ts';

test('all 14 January 2027 episodes qualify for TikTok Creator Rewards (>60s)', () => {
  assert.equal(JANUARY_EPISODES_1_14.length, 14);
  assert.equal(JANUARY_SCALE_PLAN_15_31.length, 17);
  JANUARY_EPISODES_1_14.forEach((ep, idx) => {
    assert.equal(ep.day, idx + 1);
    assert.ok(ep.hookOverlay.length > 0);
    assert.ok(ep.caption.length > 10);
    assert.ok(
      ep.durationSec >= 60 && ep.durationSec <= 90,
      `Episode ${ep.day} duration ${ep.durationSec}s must be >= 60s`
    );
  });
});

test('sampleEpisodeState drives 4-stage 64s escalation -> countdown 3-2-1 -> drop -> payoff', () => {
  const swing = JANUARY_EPISODES_1_14[0];
  const sHook = sampleEpisodeState(swing, 0.8);
  const sStage2 = sampleEpisodeState(swing, swing.durationSec * 0.35);
  const sStage3 = sampleEpisodeState(swing, swing.durationSec * 0.65);
  const sPeak = sampleEpisodeState(swing, swing.durationSec * 0.8);
  const sCountdown = sampleEpisodeState(swing, swing.durationSec * 0.88);
  const sDrop = sampleEpisodeState(swing, swing.durationSec * 0.92);
  const sPayoff = sampleEpisodeState(swing, swing.durationSec * 0.97);

  assert.equal(sHook.phase, 'hook');
  assert.equal(sHook.stageNumber, 1);
  assert.equal(sStage2.stageNumber, 2);
  assert.equal(sStage3.stageNumber, 3);
  assert.equal(sPeak.stageNumber, 4);
  assert.ok(sPeak.metricValue >= 900);
  assert.equal(sCountdown.countdown, 1);
  assert.equal(sDrop.phase, 'drop');
  assert.ok(sDrop.fovDeg > sHook.fovDeg);
  assert.ok(sDrop.speedNorm > sPeak.speedNorm);
  assert.equal(sPayoff.phase, 'payoff');
  assert.ok(sPayoff.payoffBurst > 0);
});

test('formatHudValue and formatMetricWithUnit format English decimals without gap before degree sign', () => {
  assert.equal(formatHudValue(1000, 1), '1,000.0');
  assert.equal(formatHudValue(89.4, 0), '89');
  assert.equal(formatMetricWithUnit(89.4, '°', 0), '89°');
  assert.equal(formatMetricWithUnit(1000, 'm', 1), '1,000.0 m');
});

test('encodeStereoWav writes a valid 44-byte RIFF/WAVE header', () => {
  const l = new Float32Array(100);
  const r = new Float32Array(100);
  const wav = encodeStereoWav(l, r, 44100);
  assert.equal(wav.length, 44 + 100 * 4);
  const ascii = String.fromCharCode(...wav.slice(0, 4));
  const wave = String.fromCharCode(...wav.slice(8, 12));
  assert.equal(ascii, 'RIFF');
  assert.equal(wave, 'WAVE');
});

test('renderEpisodeWavBytes produces non-silent stereo reverb WAV audio for episode 1 and 2', () => {
  for (const ep of [JANUARY_EPISODES_1_14[0], JANUARY_EPISODES_1_14[1]]) {
    const shortEp = { ...ep, durationSec: 2 };
    const wav = renderEpisodeWavBytes(shortEp, 8000);
    assert.ok(wav.length > 44 + 8000 * 4 * 1.9);
    let maxByte = 0;
    for (let i = 44; i < wav.length; i++) {
      if (wav[i] > maxByte && wav[i] < 255) maxByte = wav[i];
    }
    assert.ok(maxByte > 10);
  }
});
