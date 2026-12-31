import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPendulumTrack,
  evaluateDopamineCue,
  samplePendulumAt,
} from './pendulumPhysics.ts';

test('buildPendulumTrack produces natural oscillating swing with growing amplitude and countdown apex', () => {
  const track = buildPendulumTrack(64, 28, 30);
  assert.ok(track.samples.length >= 64 * 30);

  let maxEarly = 0;
  let maxLate = 0;
  for (let t = 0; t < 14; t += 0.2) {
    maxEarly = Math.max(maxEarly, Math.abs(samplePendulumAt(track, t).theta));
  }
  for (let t = 40; t < 54; t += 0.2) {
    maxLate = Math.max(maxLate, Math.abs(samplePendulumAt(track, t).theta));
  }

  // Pendulum must actually pump higher over stages and stay bounded under 90°
  assert.ok(maxLate > maxEarly + 0.25, `expected ${maxLate} > ${maxEarly} + 0.25`);
  assert.ok(maxLate < Math.PI / 2, 'swing should stay realistically under horizontal 90°');

  // At nadir crossing, speedNorm should be high and apexProximity low
  const hold = samplePendulumAt(track, 55.5);
  assert.ok(Math.abs(hold.theta) > 1.15, 'countdown should hold near high apex');
});

test('evaluateDopamineCue returns open-loop teaser and triggers punch on landmark crossing', () => {
  const before = evaluateDopamineCue('m', 210, 1000);
  assert.equal(before.nextTeaser, 'TARGET: EIFFEL TOWER · 300m');
  assert.equal(before.currentBadge, 'CLEARED: GREAT PYRAMID · 139m');

  const hit = evaluateDopamineCue('m', 306, 1000);
  assert.equal(hit.currentBadge, 'CLEARED: EIFFEL TOWER · 300m');
  assert.ok(hit.punch > 0.7, 'crossing landmark should trigger visual punch');
  assert.equal(hit.nextTeaser, 'TARGET: ONE WTC · 541m');
});
