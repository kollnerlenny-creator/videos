/**
 * Deterministic non-linear Euler-Cromer pendulum ODE solver & viral
 * landmark-milestone dopamine tracker for realistic 3D POV motion.
 */

export interface PendulumSample {
  theta: number; // angle from vertical downward (radians)
  omega: number; // angular velocity (rad/s)
  alpha: number; // angular acceleration (rad/s^2)
  speedNorm: number; // normalized speed magnitude [0..1]
  apexProximity: number; // 1.0 right at weightless apex stall, 0.0 at bottom nadir
}

export interface PendulumTrack {
  durationSec: number;
  stepSec: number;
  samples: PendulumSample[];
}

/**
 * Integrates: d2theta/dt2 = -(g / L) * sin(theta) - damping * omega + pumpTorque
 * using Euler-Cromer (symplectic) so energy stays physically coherent across
 * 64 seconds with true gravity hang-time at apex and fast nadir whip.
 */
export function buildPendulumTrack(
  durationSec: number,
  rodLengthM = 28,
  sampleRateHz = 60
): PendulumTrack {
  const g = 9.81;
  const damping = 0.032;
  const stepSec = 1 / sampleRateHz;
  const totalSteps = Math.max(2, Math.ceil(durationSec * sampleRateHz) + 1);
  const subSteps = 4; // 240Hz physics accuracy
  const subDt = stepSec / subSteps;

  // Start already mid-swing (in medias res hook!) rather than dead still at 0
  let theta = 0.56;
  let omega = 0.25;
  let maxOmega = 1.1;

  const raw: Array<{ theta: number; omega: number; alpha: number }> = [];

  for (let i = 0; i < totalSteps; i++) {
    const t = i * stepSec;
    const progress = Math.min(1, t / Math.max(1, durationSec));
    let lastAlpha = 0;

    for (let s = 0; s < subSteps; s++) {
      // Smoothly escalating target peak angle across 4 stages (32° -> 50° -> 68° -> 81°!)
      const targetAngle =
        progress < 0.25
          ? 0.56 + (progress / 0.25) * 0.24
          : progress < 0.52
            ? 0.8 + ((progress - 0.25) / 0.27) * 0.26
            : progress < 0.825
              ? 1.06 + ((progress - 0.52) / 0.305) * 0.34
              : progress < 0.895
                ? 1.42 // Dramatic high apex suspense during 3-2-1 countdown
                : 1.44;

      // Exact energy-regulated human leg-pump torque (never overshoots!)
      let pump = 0;
      if (progress < 0.825) {
        const currentEnergy = 0.5 * omega * omega + (g / rodLengthM) * (1 - Math.cos(theta));
        const targetEnergy = (g / rodLengthM) * (1 - Math.cos(targetAngle));
        const energyErr = targetEnergy - currentEnergy;
        // Smooth velocity-aligned energy injection/bleed weighted toward bottom of arc
        const nadirWeight = Math.exp(-theta * theta * 1.2);
        pump = Math.max(-0.35, Math.min(0.45, energyErr * 1.8)) * Math.tanh(omega * 4.5) * nadirWeight;
      } else if (progress < 0.895) {
        // Hold dramatically at high apex during 3-2-1 countdown (weightless suspense!)
        const holdTarget = theta >= 0 ? 1.38 : -1.38;
        pump = (holdTarget - theta) * 2.1 - omega * 2.6;
      } else {
        // Release cleanly into massive free-fall arc plunge under pure gravity!
        pump = 0;
      }

      const alpha = -(g / rodLengthM) * Math.sin(theta) - damping * omega + pump;
      // Euler-Cromer: velocity updated first, then angle
      omega += alpha * subDt;
      omega = Math.max(-2.2, Math.min(2.2, omega));
      theta += omega * subDt;
      theta = Math.max(-1.52, Math.min(1.52, theta));
      lastAlpha = alpha;
    }

    if (Math.abs(omega) > maxOmega) maxOmega = Math.abs(omega);
    raw.push({ theta, omega, alpha: lastAlpha });
  }

  const samples: PendulumSample[] = raw.map((r) => {
    const speedNorm = Math.min(1, Math.abs(r.omega) / maxOmega);
    // High when near peak height & moving slowly (stomach-float stall!)
    const angleFrac = Math.min(1, Math.abs(r.theta) / 1.35);
    const apexProximity = Math.max(0, Math.min(1, angleFrac * (1 - speedNorm * 0.82)));
    return {
      theta: r.theta,
      omega: r.omega,
      alpha: r.alpha,
      speedNorm,
      apexProximity,
    };
  });

  return { durationSec, stepSec, samples };
}

export function samplePendulumAt(track: PendulumTrack, timeSec: number): PendulumSample {
  const clamped = Math.max(0, Math.min(track.durationSec, timeSec));
  const f = clamped / track.stepSec;
  const i0 = Math.min(track.samples.length - 1, Math.floor(f));
  const i1 = Math.min(track.samples.length - 1, i0 + 1);
  const t = f - i0;
  const a = track.samples[i0];
  const b = track.samples[i1];
  return {
    theta: a.theta + (b.theta - a.theta) * t,
    omega: a.omega + (b.omega - a.omega) * t,
    alpha: a.alpha + (b.alpha - a.alpha) * t,
    speedNorm: a.speedNorm + (b.speedNorm - a.speedNorm) * t,
    apexProximity: a.apexProximity + (b.apexProximity - a.apexProximity) * t,
  };
}

export interface LandmarkMilestone {
  threshold: number;
  label: string;
}

const HEIGHT_LANDMARKS: LandmarkMilestone[] = [
  { threshold: 25, label: 'TREETOPS · 25m' },
  { threshold: 93, label: 'STATUE OF LIBERTY · 93m' },
  { threshold: 139, label: 'GREAT PYRAMID · 139m' },
  { threshold: 300, label: 'EIFFEL TOWER · 300m' },
  { threshold: 541, label: 'ONE WTC · 541m' },
  { threshold: 828, label: 'BURJ KHALIFA · 828m' },
  { threshold: 1000, label: 'WORLD RECORD · 1,000m' },
  { threshold: 1500, label: 'CLOUD DECK · 1,500m' },
  { threshold: 2000, label: 'SKY LIMIT · 2,000m' },
  { threshold: 4000, label: 'EDGE OF SPACE · 4,000m' },
];

const ANGLE_LANDMARKS: LandmarkMilestone[] = [
  { threshold: 28, label: 'BLACK DIAMOND · 28°' },
  { threshold: 45, label: 'EXTREME SLIDE · 45°' },
  { threshold: 62, label: 'VERTICAL WALL · 62°' },
  { threshold: 78, label: 'FREEFALL ANGLE · 78°' },
  { threshold: 89, label: 'NEAR VERTICAL · 89°' },
];

const SPEED_LANDMARKS: LandmarkMilestone[] = [
  { threshold: 60, label: 'CITY SPEED · 60 km/h' },
  { threshold: 130, label: 'HIGHWAY · 130 km/h' },
  { threshold: 200, label: 'RACE CAR · 200 km/h' },
  { threshold: 300, label: 'BULLET TRAIN · 300 km/h' },
];

const FLOOR_LANDMARKS: LandmarkMilestone[] = [
  { threshold: 20, label: '20TH FLOOR · SKYLINE' },
  { threshold: 60, label: '60TH FLOOR · PENTHOUSE' },
  { threshold: 102, label: 'EMPIRE STATE · 102 FL' },
  { threshold: 163, label: 'BURJ KHALIFA · 163 FL' },
  { threshold: 180, label: 'TOP FLOOR · 180 FL' },
];

export interface DopamineCue {
  currentBadge: string | null;
  nextTeaser: string | null;
  punch: number; // 0..1 micro-zoom/flash intensity when crossing a milestone
}

/**
 * Generates open-loop milestone teasers ("TARGET: EIFFEL TOWER · 300m")
 * and dopamine micro-reward flashes right when the viewer passes a landmark!
 */
export function evaluateDopamineCue(
  unit: string,
  metricValue: number,
  peakValue: number
): DopamineCue {
  const list =
    unit === '°'
      ? ANGLE_LANDMARKS
      : unit === 'km/h'
        ? SPEED_LANDMARKS
        : unit === 'FL'
          ? FLOOR_LANDMARKS
          : HEIGHT_LANDMARKS;

  const relevant = list.filter((m) => m.threshold <= Math.max(peakValue * 1.05, 50));
  if (relevant.length === 0) {
    return { currentBadge: null, nextTeaser: null, punch: 0 };
  }

  let current: LandmarkMilestone | null = null;
  let next: LandmarkMilestone | null = null;

  for (const m of relevant) {
    if (metricValue >= m.threshold) {
      current = m;
    } else if (!next) {
      next = m;
    }
  }

  let punch = 0;
  if (current) {
    const span = Math.max(4, peakValue * 0.06);
    const delta = metricValue - current.threshold;
    if (delta >= 0 && delta < span) {
      punch = Math.max(0, 1 - delta / span);
    }
  }

  return {
    currentBadge: current ? `CLEARED: ${current.label}` : null,
    nextTeaser: next ? `TARGET: ${next.label}` : 'FINALE REACHED',
    punch,
  };
}
