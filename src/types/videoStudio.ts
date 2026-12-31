export type PovSceneType =
  | 'swing'
  | 'slide'
  | 'drop'
  | 'escalator'
  | 'zipline'
  | 'elevator'
  | 'coaster'
  | 'trampoline'
  | 'tunnel'
  | 'ski'
  | 'bridge'
  | 'bungee'
  | 'ice_slide'
  | 'pendulum';

export type PovSubFormat = 'Höher' | 'Steiler' | 'Schneller' | 'Endlos';

export type PovMetricCurve = 'ascent_drop' | 'steep_drop' | 'accel_loop' | 'bounce';

export type PovPayoffType = 'splash' | 'boom' | 'whoosh' | 'spark' | 'ice_burst' | 'cosmic';

export type PovMusicMood = 'tension' | 'euphoric' | 'dark' | 'arctic' | 'cosmic' | 'storm';

export type PovEnvironment =
  | 'city'
  | 'ocean'
  | 'magma'
  | 'neon'
  | 'alpine'
  | 'canyon'
  | 'ice'
  | 'space'
  | 'park'
  | 'shaft';

export interface EpisodePalette {
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  ground: string;
  trackPrimary: string;
  trackSecondary: string;
  accent: string;
  glow: string;
  suitColor: string;
  gloveColor: string;
  shoeColor: string;
  hudAccent: string;
}

export interface EpisodeAudioProfile {
  mood: PovMusicMood;
  windLevel: number;
  waterLevel: number;
  metalCreak: number;
  ratchetClicks: number;
  subBassLevel: number;
  chordRootHz: number;
  tempoBpm: number;
  payoffType: PovPayoffType;
  label: string;
  description: string;
}

export interface EpisodeHudConfig {
  label: string;
  unit: string;
  startValue: number;
  peakValue: number;
  endValue: number;
  decimals: number;
  curve: PovMetricCurve;
}

export interface JanuaryEpisode {
  id: string;
  day: number;
  dateLabel: string;
  weekday: string;
  postingSlot: string;
  phase: 'Woche 1: Hook-Test' | 'Woche 2: Mechanik-Test';
  subFormat: PovSubFormat;
  sceneType: PovSceneType;
  environment: PovEnvironment;
  title: string;
  shortTitle: string;
  hookOverlay: string;
  escalationOverlay: string;
  payoffOverlay: string;
  durationSec: number;
  palette: EpisodePalette;
  hud: EpisodeHudConfig;
  audio: EpisodeAudioProfile;
  caption: string;
  hashtags: string[];
  seoKeywords: string[];
  whyItWorks: string;
  inspiredBy: string;
  videoUrl: string;
  posterUrl: string;
  produced: boolean;
}

export interface ScalePlanItem {
  day: number;
  dateLabel: string;
  slot: string;
  subFormat: PovSubFormat;
  title: string;
  hook: string;
  rationale: string;
}

export interface EpisodeRuntimeState {
  timeSec: number;
  progress: number;
  phase: 'hook' | 'build' | 'peak' | 'countdown' | 'drop' | 'payoff';
  stageNumber: 1 | 2 | 3 | 4;
  stageLabel: string;
  metricValue: number;
  intensity: number;
  speedNorm: number;
  tiltAngleDeg: number;
  fovDeg: number;
  cameraShake: number;
  motionBlur: number;
  countdown: 3 | 2 | 1 | null;
  activeOverlay: string;
  overlayOpacity: number;
  payoffBurst: number;
  stageFlash: number;
  travelDist: number;
}
