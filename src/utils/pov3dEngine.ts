import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import type { EpisodeRuntimeState, JanuaryEpisode } from '../types/videoStudio';
import { clamp, formatMetricWithUnit, lerp, sampleEpisodeState } from './januaryMath';
import {
  buildPendulumTrack,
  evaluateDopamineCue,
  samplePendulumAt,
  type PendulumTrack,
} from './pendulumPhysics';

function seeded(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

// Smooth 2D value noise helper for photographic skin pores, asphalt aggregate, bark & foliage
function noise2D(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = seeded(xi * 127.1 + yi * 311.7);
  const b = seeded((xi + 1) * 127.1 + yi * 311.7);
  const c = seeded(xi * 127.1 + (yi + 1) * 311.7);
  const d = seeded((xi + 1) * 127.1 + (yi + 1) * 311.7);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

function fbm2D(x: number, y: number, octaves = 4): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let o = 0; o < octaves; o++) {
    val += noise2D(x * freq, y * freq) * amp;
    freq *= 2.03;
    amp *= 0.5;
  }
  return val;
}

/** Converts a 2D grayscale heightfield [0..1] into a linear OpenGL tangent-space normalMap */
function heightToNormalTexture(
  heights: Float32Array,
  w: number,
  h: number,
  strength = 2.4,
  wrap = true
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const at = (x: number, y: number) => {
    const xx = wrap ? ((x % w) + w) % w : Math.max(0, Math.min(w - 1, x));
    const yy = wrap ? ((y % h) + h) % h : Math.max(0, Math.min(h - 1, y));
    return heights[yy * w + xx];
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      let nx = -dx;
      let ny = dy;
      let nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;
      const idx = (y * w + x) * 4;
      d[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// Reusable math objects (zero GC inside animation loop)
const _dummy = new THREE.Object3D();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _right = new THREE.Vector3(1, 0, 0);
const _fwd = new THREE.Vector3(0, 0, -1);
const _qYaw = new THREE.Quaternion();
const _qPitch = new THREE.Quaternion();
const _qRoll = new THREE.Quaternion();
const _color = new THREE.Color();

export function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

/* -------------------------------------------------------------------------- */
/* PROCEDURAL HIGH-RES PBR TEXTURES (ALBEDO + NORMAL + ROUGHNESS + EMISSIVE)  */
/* -------------------------------------------------------------------------- */

function makeFabricTextures(hexColor: string): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = hexColor;
  ctx.fillRect(0, 0, size, size);

  const b = document.createElement('canvas');
  b.width = size;
  b.height = size;
  const bctx = b.getContext('2d')!;
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  // Ripstop nylon crosshatch weave + subtle jacket folds
  for (let y = 0; y < size; y += 4) {
    for (let x = 0; x < size; x += 4) {
      const n = seeded(x * 13 + y * 29);
      ctx.fillStyle = n > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.065)';
      ctx.fillRect(x, y, 2, 2);
      bctx.fillStyle = n > 0.5 ? '#969696' : '#6A6A6A';
      bctx.fillRect(x, y, 2, 2);
    }
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.18)';
  ctx.lineWidth = 3;
  bctx.strokeStyle = '#383838';
  bctx.lineWidth = 5;
  for (let y = 48; y < size; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
    bctx.beginPath();
    bctx.moveTo(0, y);
    bctx.lineTo(size, y);
    bctx.stroke();
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const bumpMap = new THREE.CanvasTexture(b);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  return { map, bumpMap };
}

function makeLeatherTextures(hexColor: string): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
} {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = hexColor;
  ctx.fillRect(0, 0, size, size);

  const b = document.createElement('canvas');
  b.width = size;
  b.height = size;
  const bctx = b.getContext('2d')!;
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Natural pebble leather Voronoi-like bump texture
      const p1 = Math.sin(x * 0.42 + noise2D(x * 0.14, y * 0.14) * 3.2);
      const p2 = Math.cos(y * 0.42 + noise2D(x * 0.14 + 9, y * 0.14 + 5) * 3.2);
      const h = clamp(0.5 + p1 * p2 * 0.35 + (noise2D(x * 0.5, y * 0.5) - 0.5) * 0.25, 0, 1);
      heights[y * size + x] = h;
      const g = Math.round(90 + h * 90);
      bctx.fillStyle = `rgb(${g},${g},${g})`;
      bctx.fillRect(x, y, 1, 1);
    }
  }
  for (let i = 0; i < 2400; i++) {
    const x = seeded(i * 7) * size;
    const y = seeded(i * 19) * size;
    const r = 1 + seeded(i * 31) * 2.0;
    const shade = seeded(i * 11) > 0.5;
    ctx.fillStyle = shade ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.07)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const bumpMap = new THREE.CanvasTexture(b);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  const normalMap = heightToNormalTexture(heights, size, size, 2.2);
  return { map, bumpMap, normalMap };
}

function makeSkyscraperFacadeMaps(
  theme: 'glass_blue' | 'limestone_warm' | 'steel_silver'
): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 1024;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const em = document.createElement('canvas');
  em.width = w;
  em.height = h;
  const ectx = em.getContext('2d')!;
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  const rm = document.createElement('canvas');
  rm.width = w;
  rm.height = h;
  const rctx = rm.getContext('2d')!;

  const heights = new Float32Array(w * h);
  heights.fill(theme === 'limestone_warm' ? 0.85 : 0.72);

  // Authentic bright sunlit Manhattan curtain-wall & limestone facade base
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  if (theme === 'glass_blue') {
    grad.addColorStop(0, '#85B8E2');
    grad.addColorStop(0.45, '#5283B2');
    grad.addColorStop(1, '#2D5278');
    rctx.fillStyle = '#1C1C1C';
  } else if (theme === 'limestone_warm') {
    grad.addColorStop(0, '#E4D8C4');
    grad.addColorStop(0.55, '#CFC0A8');
    grad.addColorStop(1, '#AFA088');
    rctx.fillStyle = '#C8C8C8';
  } else {
    grad.addColorStop(0, '#AEBDCE');
    grad.addColorStop(0.5, '#728499');
    grad.addColorStop(1, '#485769');
    rctx.fillStyle = '#303030';
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  rctx.fillRect(0, 0, w, h);

  // Subtle limestone stone grain or subtle sky cloud reflection gradient across curtain wall
  if (theme === 'limestone_warm') {
    for (let i = 0; i < 4800; i++) {
      ctx.fillStyle = seeded(i * 17) > 0.5 ? 'rgba(255,250,242,0.06)' : 'rgba(65,54,40,0.06)';
      ctx.fillRect(seeded(i * 7) * w, seeded(i * 13) * h, 3, 2);
    }
  } else {
    // Diagonal sunlit cloud reflection sweep across the glass facade
    const cloudRefl = ctx.createLinearGradient(0, 0, w, h * 0.7);
    cloudRefl.addColorStop(0, 'rgba(255,244,225,0.22)');
    cloudRefl.addColorStop(0.35, 'rgba(186,225,255,0.10)');
    cloudRefl.addColorStop(0.68, 'rgba(255,255,255,0.18)');
    cloudRefl.addColorStop(1, 'rgba(30,58,92,0.14)');
    ctx.fillStyle = cloudRefl;
    ctx.fillRect(0, 0, w, h);
  }

  const cols = theme === 'limestone_warm' ? 12 : 16;
  const rows = theme === 'limestone_warm' ? 36 : 44;
  const cw = w / cols;
  const rh = h / rows;

  const setHeightRect = (x0: number, y0: number, rw: number, rhh: number, val: number) => {
    const ix0 = Math.max(0, Math.floor(x0));
    const iy0 = Math.max(0, Math.floor(y0));
    const ix1 = Math.min(w, Math.ceil(x0 + rw));
    const iy1 = Math.min(h, Math.ceil(y0 + rhh));
    for (let yy = iy0; yy < iy1; yy++) {
      const rowOff = yy * w;
      for (let xx = ix0; xx < ix1; xx++) heights[rowOff + xx] = val;
    }
  };

  for (let r = 0; r < rows; r++) {
    const floorSkyTint = seeded(r * 23) * 0.14;
    for (let col = 0; col < cols; col++) {
      const n = seeded(r * 37 + col * 17 + (theme === 'steel_silver' ? 99 : 0));
      const px = col * cw + (theme === 'limestone_warm' ? 5 : 3);
      const py = r * rh + (theme === 'limestone_warm' ? 6 : 4);
      const pw = cw - (theme === 'limestone_warm' ? 10 : 6);
      const ph = rh - (theme === 'limestone_warm' ? 11 : 7);

      // Recessed window pane height!
      setHeightRect(px, py, pw, ph, theme === 'limestone_warm' ? 0.15 : 0.25);

      if (theme === 'limestone_warm') {
        ctx.fillStyle = n > 0.65 ? '#5B84AA' : n > 0.25 ? '#41607E' : '#293D52';
        ctx.fillRect(px, py, pw, ph);
        ctx.fillStyle = 'rgba(219, 238, 255, 0.38)';
        ctx.fillRect(px, py, pw, ph * 0.36);
        rctx.fillStyle = '#1A1A1A';
        rctx.fillRect(px, py, pw, ph);
      } else {
        const tint = n + floorSkyTint;
        if (tint > 0.78) {
          ctx.fillStyle = theme === 'glass_blue' ? '#D6ECFF' : '#E2EBF4';
        } else if (tint > 0.44) {
          ctx.fillStyle = theme === 'glass_blue' ? '#6CA1D0' : '#8A9FB6';
        } else {
          ctx.fillStyle = theme === 'glass_blue' ? '#31577E' : '#3E5066';
        }
        ctx.fillRect(px, py, pw, ph);
        // Interior blind slats or acoustic office ceiling
        if (n < 0.28) {
          ctx.fillStyle = 'rgba(241, 245, 249, 0.44)';
          ctx.fillRect(px, py, pw, ph * 0.38);
        } else if (n > 0.68 && n < 0.84) {
          ctx.fillStyle = 'rgba(255, 236, 198, 0.26)';
          ctx.fillRect(px, py + ph * 0.45, pw, ph * 0.52);
        }
      }
      if (n > 0.88) {
        ectx.fillStyle = '#FFECC7';
        ectx.fillRect(px, py, pw, ph);
      }
    }

    // Crisp horizontal floor slab / architectural spandrel band with shadow reveal
    const slabH = theme === 'limestone_warm' ? 6 : 4;
    ctx.fillStyle =
      theme === 'limestone_warm'
        ? '#EDE3D2'
        : theme === 'glass_blue'
          ? '#DCE8F5'
          : '#CBD5E1';
    ctx.fillRect(0, r * rh, w, slabH);
    setHeightRect(0, r * rh, w, slabH, 0.92);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.28)';
    ctx.fillRect(0, r * rh + slabH, w, 2);
    rctx.fillStyle = '#B8B8B8';
    rctx.fillRect(0, r * rh, w, slabH + 1);
  }

  // Crisp extruded vertical aluminum mullions + limestone corner piers
  ctx.fillStyle = theme === 'limestone_warm' ? '#E5DACA' : '#E2E8F0';
  rctx.fillStyle = '#C8C8C8';
  for (let col = 0; col <= cols; col++) {
    const mw = theme === 'limestone_warm' ? 5 : 3;
    const mx = col * cw - mw * 0.5;
    ctx.fillRect(mx, 0, mw, h);
    rctx.fillRect(mx, 0, mw, h);
    setHeightRect(mx, 0, mw, h, 0.88);
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1, 2.0);
  const emissiveMap = new THREE.CanvasTexture(em);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.wrapS = emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.repeat.set(1, 2.0);
  const roughnessMap = new THREE.CanvasTexture(rm);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(1, 2.0);
  const normalMap = heightToNormalTexture(heights, w, h, 2.4);
  normalMap.repeat.set(1, 2.0);
  return { map, emissiveMap, roughnessMap, normalMap };
}

function makeHumanSkinTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#C98C6B');
  grad.addColorStop(0.45, '#B17150');
  grad.addColorStop(1, '#97573C');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Warm hemoglobin subsurface mottling & realistic natural skin tone variation
  for (let i = 0; i < 110; i++) {
    const x = seeded(i * 19 + 3) * size;
    const y = seeded(i * 31 + 7) * size;
    const r = 16 + seeded(i * 13) * 44;
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    const warm = i % 3 === 0 ? 'rgba(208,108,84,0.11)' : 'rgba(248,208,182,0.10)';
    rg.addColorStop(0, warm);
    rg.addColorStop(1, 'rgba(220,160,130,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Faint cool bluish dorsal veins on hand & forearm
  ctx.strokeStyle = 'rgba(84,122,140,0.13)';
  ctx.lineWidth = 4.2;
  for (let v = 0; v < 4; v++) {
    ctx.beginPath();
    ctx.moveTo(64 + v * 112, 0);
    ctx.bezierCurveTo(96 + v * 105, 165, 48 + v * 118, 340, 90 + v * 110, size);
    ctx.stroke();
  }

  // Dermal micro-pores + fine diamond skin cell relief heightfield -> Normal + Roughness!
  const heights = new Float32Array(size * size);
  const bc = document.createElement('canvas');
  bc.width = size;
  bc.height = size;
  const bctx = bc.getContext('2d')!;
  const bImg = bctx.createImageData(size, size);
  const rc = document.createElement('canvas');
  rc.width = size;
  rc.height = size;
  const rctx = rc.getContext('2d')!;
  const rImg = rctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Smooth organic dermal micro-relief (no diagonal grid/waffle pattern!)
      const fine = noise2D(x * 0.18, y * 0.18) * 0.14 + noise2D(x * 0.05, y * 0.05) * 0.16;
      const pore = noise2D(x * 0.42 + 17.3, y * 0.42 + 9.1) < 0.16 ? -0.10 : 0;
      const h = clamp(0.50 + fine + pore, 0, 1);
      const idx = y * size + x;
      heights[idx] = h;
      const p4 = idx * 4;
      const bVal = Math.round(h * 255);
      bImg.data[p4] = bImg.data[p4 + 1] = bImg.data[p4 + 2] = bVal;
      bImg.data[p4 + 3] = 255;

      // Soft natural matte-satin skin roughness
      const rVal = Math.round(clamp(182 - h * 26, 138, 206));
      rImg.data[p4] = rImg.data[p4 + 1] = rImg.data[p4 + 2] = rVal;
      rImg.data[p4 + 3] = 255;
    }
  }
  bctx.putImageData(bImg, 0, 0);
  rctx.putImageData(rImg, 0, 0);

  // Subtle realistic knuckle fold shadow bands & fine pores on albedo
  for (let i = 0; i < 3200; i++) {
    const x = seeded(i * 7 + 1) * size;
    const y = seeded(i * 11 + 5) * size;
    const a = 0.035 + seeded(i * 17) * 0.065;
    ctx.fillStyle = `rgba(116,68,50,${a.toFixed(3)})`;
    ctx.fillRect(x, y, 2, 2);
  }
  // Delicate forearm hairs (thin, semi-transparent dark-blonde strokes)
  ctx.strokeStyle = 'rgba(98,68,48,0.13)';
  ctx.lineWidth = 1.0;
  for (let i = 0; i < 360; i++) {
    const x = seeded(i * 29 + 2) * size;
    const y = seeded(i * 37 + 9) * size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 3 + seeded(i * 41) * 7, y + 9 + seeded(i * 43) * 8);
    ctx.stroke();
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  const normalMap = heightToNormalTexture(heights, size, size, 1.45);
  const roughnessMap = new THREE.CanvasTexture(rc);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  return { map, bumpMap, normalMap, roughnessMap };
}

function makeNailTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0.0, '#FFFDFB'); // Pale translucent free edge tip
  grad.addColorStop(0.18, '#F4C9BC'); // Pinkish vascular nail bed
  grad.addColorStop(0.75, '#EBB8A9');
  grad.addColorStop(0.86, '#F7DED5'); // Soft pale lunula crescent near cuticle
  grad.addColorStop(1.0, '#DF9F89');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeDenimTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
} {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const bc = document.createElement('canvas');
  bc.width = size;
  bc.height = size;
  const bctx = bc.getContext('2d')!;

  ctx.fillStyle = '#334863';
  ctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Authentic 3x1 diagonal indigo twill ridge heightfield
      const twill = Math.sin((x + y * 0.72) * 1.45) * 0.25;
      const slub = (noise2D(x * 0.12, y * 0.65) - 0.5) * 0.22;
      heights[y * size + x] = clamp(0.5 + twill + slub, 0, 1);
    }
  }

  for (let i = -size; i < size * 2; i += 3) {
    ctx.strokeStyle = i % 6 === 0 ? 'rgba(218,230,245,0.055)' : 'rgba(16,24,38,0.08)';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i - size * 0.72, size);
    ctx.stroke();
    bctx.strokeStyle = i % 6 === 0 ? 'rgba(165,165,165,0.22)' : 'rgba(95,95,95,0.22)';
    bctx.lineWidth = 1.0;
    bctx.beginPath();
    bctx.moveTo(i, 0);
    bctx.lineTo(i - size * 0.72, size);
    bctx.stroke();
  }
  for (let i = 0; i < 4200; i++) {
    const x = seeded(i * 11 + 3) * size;
    const y = seeded(i * 17 + 7) * size;
    const w = 1 + seeded(i * 23) * 8;
    const light = seeded(i * 29) > 0.48;
    ctx.fillStyle = light ? 'rgba(205,220,240,0.045)' : 'rgba(14,22,36,0.055)';
    ctx.fillRect(x, y, w, 1.5);
  }
  for (const fy of [150, 190, 245, 360, 445]) {
    const fg = ctx.createLinearGradient(0, fy - 24, 0, fy + 24);
    fg.addColorStop(0, 'rgba(10,16,26,0)');
    fg.addColorStop(0.5, 'rgba(10,16,26,0.16)');
    fg.addColorStop(1, 'rgba(10,16,26,0)');
    ctx.fillStyle = fg;
    ctx.fillRect(0, fy - 24, size, 48);
  }
  ctx.strokeStyle = 'rgba(26,38,54,0.38)';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(size * 0.25, 0);
  ctx.lineTo(size * 0.25, size);
  ctx.moveTo(size * 0.75, 0);
  ctx.lineTo(size * 0.75, size);
  ctx.stroke();

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  const normalMap = heightToNormalTexture(heights, size, size, 1.65);
  return { map, bumpMap, normalMap };
}

function makeGalvanizedSteelTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#CFD8E2';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 480; i++) {
    const x = seeded(i * 19 + 3) * size;
    const y = seeded(i * 23 + 7) * size;
    const w = 2 + seeded(i * 11) * 10;
    const shade = seeded(i * 31) > 0.5 ? 'rgba(255,255,255,0.22)' : 'rgba(90,104,120,0.22)';
    ctx.fillStyle = shade;
    ctx.fillRect(x, y, w, 2 + seeded(i * 13) * 4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeFleeceSleeveTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#2B3135';
  ctx.fillRect(0, 0, size, size);
  // Subtle organic brushed cotton/fleece grain (no visible plaid checkerboard!)
  for (let i = 0; i < 4800; i++) {
    const x = seeded(i * 13 + 5) * size;
    const y = seeded(i * 19 + 11) * size;
    const light = i % 2 === 0;
    ctx.fillStyle = light ? 'rgba(210,220,218,0.032)' : 'rgba(10,12,14,0.045)';
    ctx.fillRect(x, y, 2, 1.5);
  }
  for (const fy of [52, 118, 178, 226]) {
    const fg = ctx.createLinearGradient(0, fy - 18, 0, fy + 18);
    fg.addColorStop(0, 'rgba(8,10,12,0)');
    fg.addColorStop(0.5, 'rgba(8,10,12,0.18)');
    fg.addColorStop(1, 'rgba(8,10,12,0)');
    ctx.fillStyle = fg;
    ctx.fillRect(0, fy - 18, size, 36);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeChainLinkGeometry(linkLen = 0.115, linkWidth = 0.064, wireR = 0.013): THREE.TubeGeometry {
  const halfStraight = Math.max(0.008, (linkLen - linkWidth) * 0.5);
  const r = (linkWidth - wireR * 2) * 0.5;
  const pts: THREE.Vector3[] = [];
  const segArc = 8;
  for (let i = 0; i <= segArc; i++) {
    const a = (i / segArc) * Math.PI;
    pts.push(new THREE.Vector3(Math.cos(a) * r, halfStraight + Math.sin(a) * r, 0));
  }
  for (let i = 0; i <= segArc; i++) {
    const a = Math.PI + (i / segArc) * Math.PI;
    pts.push(new THREE.Vector3(Math.cos(a) * r, -halfStraight + Math.sin(a) * r, 0));
  }
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal', 0.2);
  return new THREE.TubeGeometry(curve, 14, wireR, 5, true);
}

function makeParkGrassTexture(): THREE.CanvasTexture {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  const stripeW = s / 8;
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#2E6E32' : '#255D2A';
    ctx.fillRect(i * stripeW, 0, stripeW, s);
  }
  for (let i = 0; i < 12000; i++) {
    ctx.fillStyle =
      i % 3 === 0
        ? 'rgba(116, 186, 86, 0.26)'
        : i % 3 === 1
          ? 'rgba(16, 48, 20, 0.30)'
          : 'rgba(164, 204, 102, 0.16)';
    ctx.fillRect(seeded(i * 7) * s, seeded(i * 19) * s, 2, 4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 18);
  return tex;
}

function makeParkGrassNormal(): THREE.CanvasTexture {
  const s = 256;
  const h = new Float32Array(s * s);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      h[y * s + x] = fbm2D(x * 0.28, y * 0.28, 3);
    }
  }
  const n = heightToNormalTexture(h, s, s, 2.2);
  n.repeat.set(4, 36);
  return n;
}

function makeTreeFoliageMaps(): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
} {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#3B6F2B';
  ctx.fillRect(0, 0, s, s);

  const heights = new Float32Array(s * s);
  heights.fill(0.35);

  for (let i = 0; i < 1600; i++) {
    const lx = seeded(i * 13 + 3) * s;
    const ly = seeded(i * 29 + 7) * s;
    const rad = 4 + seeded(i * 17) * 9;
    const tone = seeded(i * 23);
    ctx.fillStyle =
      tone > 0.72
        ? '#82AE4E'
        : tone > 0.42
          ? '#558939'
          : tone > 0.16
            ? '#386327'
            : '#224118';
    ctx.beginPath();
    ctx.ellipse(lx, ly, rad, rad * 0.7, seeded(i * 7) * Math.PI, 0, Math.PI * 2);
    ctx.fill();

    const hVal = clamp(0.25 + tone * 0.75, 0, 1);
    const x0 = Math.max(0, Math.floor(lx - rad));
    const x1 = Math.min(s - 1, Math.ceil(lx + rad));
    const y0 = Math.max(0, Math.floor(ly - rad));
    const y1 = Math.min(s - 1, Math.ceil(ly + rad));
    for (let yy = y0; yy <= y1; yy++) {
      for (let xx = x0; xx <= x1; xx++) {
        heights[yy * s + xx] = hVal;
      }
    }
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  const normalMap = heightToNormalTexture(heights, s, s, 2.4);
  normalMap.repeat.set(2, 2);
  return { map, normalMap };
}

function makeBarkNormalTexture(): THREE.CanvasTexture {
  const s = 128;
  const h = new Float32Array(s * s);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      h[y * s + x] = fbm2D(x * 0.25, y * 0.05, 3);
    }
  }
  return heightToNormalTexture(h, s, s, 3.0);
}

function makeStoneWalkwayMaps(): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
} {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#756E62'; // Mortar grout
  ctx.fillRect(0, 0, s, s);
  const heights = new Float32Array(s * s);
  heights.fill(0.15);

  const rows = 16;
  const cols = 8;
  const rh = s / rows;
  const cw = s / cols;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const shade = 152 + Math.floor(seeded(r * 19 + col * 11) * 30);
      const px = col * cw + off + 2;
      const py = r * rh + 2;
      const pw = cw - 4;
      const ph = rh - 4;
      ctx.fillStyle = `rgb(${shade}, ${shade - 5}, ${shade - 13})`;
      ctx.fillRect(px, py, pw, ph);
      const ix0 = Math.max(0, Math.floor(px));
      const iy0 = Math.max(0, Math.floor(py));
      const ix1 = Math.min(s, Math.ceil(px + pw));
      const iy1 = Math.min(s, Math.ceil(py + ph));
      const stoneH = 0.72 + seeded(r * 31 + col * 7) * 0.22;
      for (let yy = iy0; yy < iy1; yy++) {
        for (let xx = ix0; xx < ix1; xx++) {
          heights[yy * s + xx] = stoneH + (noise2D(xx * 0.2, yy * 0.2) - 0.5) * 0.14;
        }
      }
    }
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1, 24);
  const normalMap = heightToNormalTexture(heights, s, s, 2.8);
  normalMap.repeat.set(1, 24);
  return { map, normalMap };
}

function makeCityStreetMaps(): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  const rm = document.createElement('canvas');
  rm.width = s;
  rm.height = s;
  const rctx = rm.getContext('2d')!;
  const heights = new Float32Array(s * s);

  ctx.fillStyle = '#798390';
  ctx.fillRect(0, 0, s, s);
  rctx.fillStyle = '#C8C8C8';
  rctx.fillRect(0, 0, s, s);

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      heights[y * s + x] = fbm2D(x * 0.35, y * 0.35, 3);
    }
  }

  for (let i = 0; i < 6500; i++) {
    ctx.fillStyle = seeded(i * 11) > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)';
    ctx.fillRect(seeded(i * 7) * s, seeded(i * 19) * s, 2, 2);
  }

  for (let i = 0; i < s; i += 128) {
    // Pale sunlit concrete sidewalks with subtle expansion seams
    ctx.fillStyle = '#B8C0CA';
    ctx.fillRect(i, 0, 32, s);
    ctx.fillRect(0, i, s, 32);
    // Textured Manhattan dark asphalt roadbed + tire wear tracks
    ctx.fillStyle = '#3C4450';
    ctx.fillRect(i + 5, 0, 22, s);
    ctx.fillRect(0, i + 5, s, 22);
    // Smooth damp specular road sheen variation
    rctx.fillStyle = '#787878';
    rctx.fillRect(i + 6, 0, 20, s);
    rctx.fillRect(0, i + 6, s, 20);
    // Double yellow NYC center line
    ctx.fillStyle = 'rgba(245, 192, 60, 0.82)';
    ctx.fillRect(i + 15.2, 0, 0.8, s);
    ctx.fillRect(i + 16.4, 0, 0.8, s);
    // Crisp dashed lane dividers
    ctx.fillStyle = 'rgba(248, 250, 252, 0.72)';
    for (let d = 0; d < s; d += 18) {
      ctx.fillRect(i + 10.5, d, 1.3, 8);
      ctx.fillRect(i + 20.5, d, 1.3, 8);
      ctx.fillRect(d, i + 10.5, 8, 1.3);
      ctx.fillRect(d, i + 20.5, 8, 1.3);
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(18, 18);
  const normalMap = heightToNormalTexture(heights, s, s, 1.85);
  normalMap.repeat.set(18, 18);
  const roughnessMap = new THREE.CanvasTexture(rm);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(18, 18);
  return { map, normalMap, roughnessMap };
}

/** Dusk Manhattan street canyon asphalt + muted concrete grid ($0 procedural!) */
function makeDuskCityStreetMaps(): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  const rm = document.createElement('canvas');
  rm.width = s;
  rm.height = s;
  const rctx = rm.getContext('2d')!;
  const heights = new Float32Array(s * s);

  ctx.fillStyle = '#262B3A'; // Deep indigo-slate shadowed urban lot base
  ctx.fillRect(0, 0, s, s);
  rctx.fillStyle = '#B8B8B8';
  rctx.fillRect(0, 0, s, s);

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      heights[y * s + x] = fbm2D(x * 0.35, y * 0.35, 3);
    }
  }
  for (let i = 0; i < 6500; i++) {
    ctx.fillStyle = seeded(i * 11) > 0.5 ? 'rgba(180,190,220,0.05)' : 'rgba(6,8,16,0.12)';
    ctx.fillRect(seeded(i * 7) * s, seeded(i * 19) * s, 2, 2);
  }
  for (let i = 0; i < s; i += 128) {
    // Weathered dusk concrete sidewalks
    ctx.fillStyle = '#4B4E5C';
    ctx.fillRect(i, 0, 32, s);
    ctx.fillRect(0, i, s, 32);
    // Dark slate asphalt roadway
    ctx.fillStyle = '#1E222E';
    ctx.fillRect(i + 5, 0, 22, s);
    ctx.fillRect(0, i + 5, s, 22);
    // Slight glossy tire wear reflection sheen at dusk
    rctx.fillStyle = '#5C5C5C';
    rctx.fillRect(i + 6, 0, 20, s);
    rctx.fillRect(0, i + 6, s, 20);
    // Muted NYC double yellow center line
    ctx.fillStyle = 'rgba(202, 148, 52, 0.72)';
    ctx.fillRect(i + 15.2, 0, 0.8, s);
    ctx.fillRect(i + 16.4, 0, 0.8, s);
    // Subtle lane dashes
    ctx.fillStyle = 'rgba(214, 218, 228, 0.48)';
    for (let d = 0; d < s; d += 18) {
      ctx.fillRect(i + 10.5, d, 1.3, 8);
      ctx.fillRect(i + 20.5, d, 1.3, 8);
      ctx.fillRect(d, i + 10.5, 8, 1.3);
      ctx.fillRect(d, i + 20.5, 8, 1.3);
    }
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(18, 18);
  const normalMap = heightToNormalTexture(heights, s, s, 1.85);
  normalMap.repeat.set(18, 18);
  const roughnessMap = new THREE.CanvasTexture(rm);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(18, 18);
  return { map, normalMap, roughnessMap };
}

/** Procedural golden-hour NYC equirectangular environment texture ($0 zero-API real sky reflection IBL!) */
function makeOutdoorCityEnvTexture(isDuskManhattan = false): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  if (isDuskManhattan) {
    // Belt-of-Venus dusty blue -> lavender-pink -> warm peach sunset -> deep indigo city bounce
    grad.addColorStop(0.0, '#6B82AA');
    grad.addColorStop(0.28, '#B8A8C2');
    grad.addColorStop(0.46, '#F4BD9E');
    grad.addColorStop(0.51, '#8094B2');
    grad.addColorStop(0.65, '#3A4662');
    grad.addColorStop(1.0, '#1B2235');
  } else {
    grad.addColorStop(0.0, '#16458C');   // Deep azure zenith
    grad.addColorStop(0.32, '#4D8EE0');  // Mid sky
    grad.addColorStop(0.49, '#F7CCA1');  // Golden hour horizon glow
    grad.addColorStop(0.52, '#8F9BAC');  // Distant city ambient horizon
    grad.addColorStop(0.75, '#4A5568');  // Urban street bounce
    grad.addColorStop(1.0, '#283242');   // Asphalt bounce
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Soft sunlit sky clouds + warm sunset glow
  const sunG = ctx.createRadialGradient(w * 0.65, h * 0.44, 2, w * 0.65, h * 0.44, isDuskManhattan ? 48 : 34);
  if (isDuskManhattan) {
    sunG.addColorStop(0, 'rgba(255,222,190,0.88)');
    sunG.addColorStop(0.35, 'rgba(244,175,148,0.52)');
    sunG.addColorStop(1, 'rgba(244,160,150,0.0)');
  } else {
    sunG.addColorStop(0, 'rgba(255,252,235,1.0)');
    sunG.addColorStop(0.28, 'rgba(255,220,158,0.82)');
    sunG.addColorStop(1, 'rgba(255,200,130,0.0)');
  }
  ctx.fillStyle = sunG;
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = isDuskManhattan ? 'rgba(248,214,205,0.22)' : 'rgba(255,250,242,0.34)';
    ctx.beginPath();
    ctx.ellipse(seeded(i * 19) * w, h * (0.22 + seeded(i * 7) * 0.2), 24 + seeded(i * 11) * 32, 5 + seeded(i * 13) * 6, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  return tex;
}

function makeSoftParticleTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,0.92)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.42)');
  g.addColorStop(1, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function makePlankTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#523620';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(25,12,4,0.24)' : 'rgba(195,145,88,0.14)';
    ctx.fillRect(0, seeded(i * 13) * 512, 512, 2 + seeded(i * 7) * 6);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/* -------------------------------------------------------------------------- */
/* REALISTIC ATMOSPHERE (PREETHAM RAYLEIGH/MIE SKY + VOLUMETRIC CLOUD DECK)   */
/* -------------------------------------------------------------------------- */

function setupRealisticAtmosphere(
  scene: THREE.Scene,
  ep: JanuaryEpisode
): {
  sky: Sky | THREE.Mesh;
  cloudLayer: THREE.Mesh | null;
  cloudUniforms: { uTime: { value: number } } | null;
  sunDir: THREE.Vector3;
} {
  const isNight =
    ep.environment === 'space' || ep.environment === 'ice' || ep.environment === 'neon';
  const sunDir = new THREE.Vector3();

  if (!isNight) {
    const isGolden = ep.environment === 'city' || ep.environment === 'canyon' || ep.environment === 'shaft';
    const isOcean = ep.environment === 'ocean';

    let sky: Sky | THREE.Mesh;
    // Crisp custom sky dome shader for ALL daytime environments (eliminates flat grey/white blowout!)
    const skyPreset =
      ep.environment === 'ocean'
        ? {
            elev: 28,
            azim: 132,
            horizon: 'vec3(0.72, 0.90, 0.98)',
            mid: 'vec3(0.18, 0.58, 0.94)',
            zenith: 'vec3(0.03, 0.25, 0.68)',
            glow: 'vec3(1.0, 0.94, 0.78)',
            cloud: 'vec3(1.0, 0.99, 0.97)',
          }
        : ep.environment === 'alpine'
          ? {
              elev: 24,
              azim: 140,
              horizon: 'vec3(0.84, 0.91, 0.97)',
              mid: 'vec3(0.28, 0.58, 0.92)',
              zenith: 'vec3(0.08, 0.28, 0.70)',
              glow: 'vec3(1.0, 0.95, 0.85)',
              cloud: 'vec3(1.0, 1.0, 1.0)',
            }
          : ep.environment === 'canyon'
            ? {
                elev: 16,
                azim: 122,
                horizon: 'vec3(0.98, 0.68, 0.42)',
                mid: 'vec3(0.56, 0.44, 0.72)',
                zenith: 'vec3(0.14, 0.22, 0.54)',
                glow: 'vec3(1.0, 0.78, 0.45)',
                cloud: 'vec3(1.0, 0.86, 0.72)',
              }
            : ep.environment === 'park'
              ? {
                  elev: 30,
                  azim: 125,
                  horizon: 'vec3(0.78, 0.90, 0.98)',
                  mid: 'vec3(0.26, 0.60, 0.95)',
                  zenith: 'vec3(0.07, 0.30, 0.76)',
                  glow: 'vec3(1.0, 0.92, 0.72)',
                  cloud: 'vec3(1.0, 0.99, 0.95)',
                }
              : ep.day === 1
                ? {
                    // Authentic Lower Manhattan golden-hour dusk ("Belt of Venus" pink-peach -> pale blue-lavender)
                    elev: 13,
                    azim: 106,
                    horizon: 'vec3(0.95, 0.73, 0.69)',
                    mid: 'vec3(0.76, 0.72, 0.85)',
                    zenith: 'vec3(0.42, 0.54, 0.74)',
                    glow: 'vec3(1.0, 0.74, 0.56)',
                    cloud: 'vec3(0.96, 0.82, 0.80)',
                  }
                : {
                    elev: 24,
                    azim: 118,
                    horizon: 'vec3(0.95, 0.80, 0.62)',
                    mid: 'vec3(0.35, 0.64, 0.96)',
                    zenith: 'vec3(0.11, 0.34, 0.78)',
                    glow: 'vec3(1.0, 0.85, 0.58)',
                    cloud: 'vec3(1.0, 0.97, 0.92)',
                  };
    const phi = THREE.MathUtils.degToRad(90 - skyPreset.elev);
    const theta = THREE.MathUtils.degToRad(skyPreset.azim);
    sunDir.setFromSphericalCoords(1, phi, theta);

    const skyGeo = new THREE.SphereGeometry(3800, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uSunDir: { value: sunDir.clone() },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        varying vec3 vWorldDir;
        float hash21(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
                     mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
        }
        void main() {
          vec3 d = normalize(vWorldDir);
          float h = clamp(d.y, 0.0, 1.0);
          vec3 horizon = ${skyPreset.horizon};
          vec3 midSky  = ${skyPreset.mid};
          vec3 zenith  = ${skyPreset.zenith};
          vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.28, h));
          col = mix(col, zenith, smoothstep(0.22, 0.85, h));

          float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
          col += ${skyPreset.glow} * pow(sunDot, ${ep.day === 1 ? '6.0' : '10.0'}) * ${ep.day === 1 ? '0.24' : '0.36'};
          ${ep.day === 1 ? '' : 'col += vec3(1.0, 0.98, 0.90) * smoothstep(0.995, 0.9992, sunDot) * 1.0;'}

          if (d.y > 0.05) {
            vec2 cuv = d.xz / (d.y + 0.22) * 1.45;
            float wisp = vnoise(cuv * 2.0) * 0.55 + vnoise(cuv * 4.5) * 0.3 + vnoise(cuv * 9.0) * 0.15;
            float mask = smoothstep(0.54, 0.80, wisp) * smoothstep(0.05, 0.22, d.y) * ${ep.day === 1 ? '0.26' : '0.5'};
            col = mix(col, ${skyPreset.cloud}, mask);
          }
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    sky = new THREE.Mesh(skyGeo, skyMat);
    scene.add(sky);

    // Translucent volumetric FBM drifting cloud deck floating high below peak swing!
    let cloudLayer: THREE.Mesh | null = null;
    let cloudUniforms: { uTime: { value: number } } | null = null;
    if (ep.environment !== 'magma') {
      cloudUniforms = { uTime: { value: 0 } };
      const cGeo = new THREE.PlaneGeometry(3600, 3600);
      cGeo.rotateX(-Math.PI / 2);
      const cMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: cloudUniforms.uTime,
          uSunColor: { value: new THREE.Color(ep.day === 1 ? '#F2CBC6' : isGolden ? '#FFD6A5' : '#FFFFFF') },
          uShadowColor: { value: new THREE.Color(ep.day === 1 ? '#7B7C96' : isGolden ? '#7E8BA3' : '#CBD5E1') },
        },
        vertexShader: `
          varying vec2 vUv;
          varying float vDist;
          void main() {
            vUv = uv;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vDist = length(wp.xz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform vec3 uSunColor;
          uniform vec3 uShadowColor;
          varying vec2 vUv;
          varying float vDist;

          float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
          float noise(vec2 p) {
            vec2 i = floor(p); vec2 f = fract(p);
            f = f*f*(3.0-2.0*f);
            return mix(mix(hash(i), hash(i+vec2(1,0)), f.x),
                       mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
          }
          float fbm(vec2 p) {
            float v = 0.0; float a = 0.5;
            for (int i=0; i<4; i++) { v += a * noise(p); p *= 2.02; a *= 0.5; }
            return v;
          }
          void main() {
            vec2 p = vUv * 8.0 + vec2(uTime * 0.015, uTime * 0.008);
            float n = fbm(p);
            float edgeFade = 1.0 - smoothstep(950.0, 1750.0, vDist);
            // Leave clear corridor right around center so city/ocean stay dramatic!
            float hole = smoothstep(70.0, 260.0, vDist);
            float alpha = smoothstep(0.46, 0.78, n) * 0.68 * edgeFade * (0.35 + hole * 0.65);
            vec3 col = mix(uShadowColor, uSunColor, smoothstep(0.45, 0.85, n));
            gl_FragColor = vec4(col, alpha);
          }
        `,
      });
      cloudLayer = new THREE.Mesh(cGeo, cMat);
      cloudLayer.visible = ep.day !== 1; // Keep Day 1 dusk Manhattan sky clean like real aerial photo
      cloudLayer.position.y =
        ep.environment === 'city'
          ? 28
          : ep.environment === 'ocean'
            ? 145
            : ep.environment === 'alpine'
              ? 18
              : 320;
      scene.add(cloudLayer);
    }

    return { sky, cloudLayer, cloudUniforms, sunDir };
  }

  // Deep atmospheric night / polar aurora / space starfield dome
  sunDir.set(0.25, 0.35, -0.9).normalize();
  const geo = new THREE.SphereGeometry(2800, 24, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: new THREE.Color(ep.palette.skyTop) },
      uMid: { value: new THREE.Color(ep.palette.skyMid) },
      uHorizon: { value: new THREE.Color(ep.palette.skyHorizon) },
      uAurora: { value: ep.environment === 'ice' ? 1.0 : 0.0 },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHorizon; uniform float uAurora;
      varying vec3 vDir;
      float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uHorizon, uMid, smoothstep(0.42, 0.68, h));
        col = mix(col, uTop, smoothstep(0.62, 0.96, h));
        if (uAurora > 0.5 && d.y > 0.05) {
          float w = sin(d.x * 6.5) * 0.08 + cos(d.z * 4.5) * 0.06;
          float b1 = exp(-pow((d.y - 0.32 - w) * 6.0, 2.0));
          float b2 = exp(-pow((d.y - 0.46 + w * 0.7) * 7.0, 2.0));
          col += vec3(0.12, 0.9, 0.62) * b1 * 0.65 + vec3(0.2, 0.68, 1.0) * b2 * 0.42;
        }
        // Crisp pinpoint circular stars
        vec2 sg = vec2(atan(d.z, d.x) * 48.0, d.y * 64.0);
        vec2 cell = floor(sg);
        vec2 f = fract(sg) - 0.5;
        float s = hash(cell);
        if (s > 0.962 && d.y > -0.15) {
          vec2 off = (vec2(hash(cell + 1.9), hash(cell + 5.1)) - 0.5) * 0.5;
          float dotStar = smoothstep(0.09, 0.012, length(f - off));
          col += vec3(1.0) * dotStar * 0.95;
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  scene.add(mesh);
  return { sky: mesh, cloudLayer: null, cloudUniforms: null, sunDir };
}

/* -------------------------------------------------------------------------- */
/* REALISTIC TEXTURED ACTION-CAM POV RIG (NO TOY BLOBS!)                      */
/* -------------------------------------------------------------------------- */

function buildRealisticPovRig(
  ep: JanuaryEpisode,
  registerTex: (t: THREE.CanvasTexture) => THREE.CanvasTexture
): {
  root: THREE.Group;
  leftArmGroup: THREE.Group;
  rightArmGroup: THREE.Group;
  leftWrist: THREE.Vector3;
  rightWrist: THREE.Vector3;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  legsGroup: THREE.Group;
  gripBar: THREE.Group;
  skisGroup: THREE.Group;
  leftShackle: THREE.Mesh;
  rightShackle: THREE.Mesh;
  isRealDay1: boolean;
} {
  const root = new THREE.Group();
  const isRealDay1 = ep.day === 1;

  // For Tag 01 cinema benchmark, use realistic dark tactical outerwear with crisp sunlit readability
  const suitHex = ep.day === 1 ? '#2A3340' : ep.palette.suitColor;
  const gloveHex = ep.day === 1 ? '#1F2530' : ep.palette.gloveColor;
  const shoeHex = ep.day === 1 ? '#334155' : ep.palette.shoeColor;

  const fabric = makeFabricTextures(suitHex);
  registerTex(fabric.map);
  registerTex(fabric.bumpMap);
  const leather = makeLeatherTextures(gloveHex);
  registerTex(leather.map);
  registerTex(leather.bumpMap);
  registerTex(leather.normalMap);

  const jacketMat = new THREE.MeshStandardMaterial({
    map: fabric.map,
    bumpMap: fabric.bumpMap,
    bumpScale: 0.015,
    roughness: 0.68,
    metalness: 0.08,
  });
  const gloveMat = new THREE.MeshStandardMaterial({
    map: leather.map,
    bumpMap: leather.bumpMap,
    bumpScale: 0.008,
    normalMap: leather.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.54,
    metalness: 0.08,
  });
  const strapMat = new THREE.MeshStandardMaterial({
    color: '#111827',
    roughness: 0.78,
    metalness: 0.15,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: '#94A3B8',
    roughness: 0.28,
    metalness: 0.92,
  });
  const shoeMeshMat = new THREE.MeshStandardMaterial({
    color: shoeHex,
    bumpMap: fabric.bumpMap,
    bumpScale: 0.006,
    roughness: 0.56,
    metalness: 0.06,
  });
  const soleMat = new THREE.MeshStandardMaterial({
    color: '#F1F5F9',
    roughness: 0.88,
  });
  const barMat = new THREE.MeshPhysicalMaterial({
    color: ep.palette.accent,
    roughness: 0.2,
    metalness: 0.55,
    clearcoat: 0.8,
    clearcoatRoughness: 0.15,
  });

  const skinTexSet = isRealDay1 ? makeHumanSkinTextures() : null;
  const nailTex = isRealDay1 ? registerTex(makeNailTexture()) : null;
  const denimTexSet = isRealDay1 ? makeDenimTextures() : null;
  const fleeceTex = isRealDay1 ? registerTex(makeFleeceSleeveTexture()) : null;
  const steelChainTex = isRealDay1 ? registerTex(makeGalvanizedSteelTexture()) : null;
  if (skinTexSet) {
    registerTex(skinTexSet.map);
    registerTex(skinTexSet.bumpMap);
    registerTex(skinTexSet.normalMap);
    registerTex(skinTexSet.roughnessMap);
  }
  if (denimTexSet) {
    registerTex(denimTexSet.map);
    registerTex(denimTexSet.bumpMap);
    registerTex(denimTexSet.normalMap);
  }

  const skinMat = skinTexSet
    ? new THREE.MeshPhysicalMaterial({
        map: skinTexSet.map,
        normalMap: skinTexSet.normalMap,
        normalScale: new THREE.Vector2(0.24, 0.24),
        roughnessMap: skinTexSet.roughnessMap,
        roughness: 0.72,
        metalness: 0.0,
        emissive: new THREE.Color('#000000'),
        emissiveIntensity: 0,
        sheen: 0.14,
        sheenColor: new THREE.Color('#E8B498'),
        sheenRoughness: 0.72,
        clearcoat: 0.03,
        clearcoatRoughness: 0.65,
      })
    : gloveMat;
  const nailMat = new THREE.MeshPhysicalMaterial({
    map: nailTex,
    color: nailTex ? '#FFFFFF' : '#F2D5C9',
    roughness: 0.22,
    metalness: 0.0,
    clearcoat: 0.9,
    clearcoatRoughness: 0.14,
  });
  const denimMat = denimTexSet
    ? new THREE.MeshStandardMaterial({
        map: denimTexSet.map,
        normalMap: denimTexSet.normalMap,
        normalScale: new THREE.Vector2(0.75, 0.75),
        bumpMap: denimTexSet.bumpMap,
        bumpScale: 0.012,
        roughness: 0.86,
        metalness: 0.02,
      })
    : jacketMat;
  const hoodieMat = fleeceTex
    ? new THREE.MeshStandardMaterial({
        map: fleeceTex,
        bumpMap: fabric.bumpMap,
        bumpScale: 0.012,
        roughness: 0.88,
        metalness: 0.02,
      })
    : jacketMat;
  const sockMat = new THREE.MeshStandardMaterial({
    color: '#ECEBE6',
    roughness: 0.94,
  });
  const chainGripMat = steelChainTex
    ? new THREE.MeshStandardMaterial({
        map: steelChainTex,
        color: '#DCE4EC',
        emissive: new THREE.Color('#475569'),
        emissiveIntensity: 0.22,
        roughness: 0.26,
        metalness: 0.88,
      })
    : metalMat;

  // Anatomically continuous bare human hand & forearm gripping vertical galvanized steel chain!
  // Chain runs cleanly down local (0, y, -0.026). One single continuous TubeGeometry spine = ZERO seams!
  const makeRealBareHand = (side: number): THREE.Group => {
    const g = new THREE.Group();
    const chainZ = -0.026;
    const upY = new THREE.Vector3(0, 1, 0);

    // Unified continuous arm spine from inside the cuff straight into the outer palm!
    const pCuffEnd = new THREE.Vector3(side * 0.049, -0.082, 0.142);
    const pCuffStart = new THREE.Vector3(side * 0.039, -0.056, 0.092);
    const pWrist = new THREE.Vector3(side * 0.028, -0.028, 0.036);
    const armDir = new THREE.Vector3().subVectors(pCuffEnd, pWrist).normalize();
    const armQuat = new THREE.Quaternion().setFromUnitVectors(upY, armDir);

    // ONE seamless organic tapered forearm -> wrist -> palm heel tube (zero caps, zero notches!)
    const forearmCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.021, -0.002, chainZ + 0.012), // Inner metacarpal anchor
      new THREE.Vector3(side * 0.025, -0.018, 0.016),          // Palm heel taper
      pWrist,                                                  // Slim wrist crease
      new THREE.Vector3(side * 0.035, -0.044, 0.068),          // Lower forearm
      pCuffStart,                                              // Entering cuff
      new THREE.Vector3(side * 0.045, -0.072, 0.122),          // Hidden inside cuff
    ]);
    const forearmGeo = new THREE.TubeGeometry(forearmCurve, 26, 0.0265, 22, false);
    const fPos = forearmGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < fPos.count; i++) {
      const ringIdx = Math.floor(i / 23);
      const t = clamp(ringIdx / 26, 0, 1);
      const center = forearmCurve.getPointAt(t);
      // Natural oval cross-section: slim at wrist (t≈0.38), fuller at forearm (t→1), slightly flattened at palm heel (t→0)
      const wristDip = 1.0 - Math.exp(-Math.pow((t - 0.36) / 0.22, 2)) * 0.14;
      const swell = 0.88 + t * 0.32;
      const scaleW = wristDip * swell * (t < 0.28 ? 0.72 + t * 0.8 : 0.94);
      const scaleH = wristDip * swell * 1.04;
      fPos.setXYZ(
        i,
        center.x + (fPos.getX(i) - center.x) * scaleW,
        center.y + (fPos.getY(i) - center.y) * scaleH,
        center.z + (fPos.getZ(i) - center.z) * scaleW
      );
    }
    forearmGeo.computeVertexNormals();
    const forearmMesh = new THREE.Mesh(forearmGeo, skinMat);
    g.add(forearmMesh);

    // Sleek rounded anatomical metacarpal palm (smooth capsule — zero boxy corners!)
    const palmCurve = new THREE.Mesh(new THREE.CapsuleGeometry(0.0235, 0.044, 12, 20), skinMat);
    palmCurve.scale.set(0.56, 0.96, 1.02);
    palmCurve.position.set(side * 0.021, -0.002, chainZ + 0.006);
    palmCurve.rotation.y = -side * 0.16;
    palmCurve.rotation.x = 0.12;
    g.add(palmCurve);

    // 4 continuous articulated fingers wrapping snugly around the steel chain (TubeGeometry, zero gaps!)
    const fingerSpecs = [
      { y: 0.025, r: 0.0086, reach: 1.0 },   // Index
      { y: 0.007, r: 0.0090, reach: 1.04 },  // Middle
      { y: -0.011, r: 0.0085, reach: 0.96 }, // Ring
      { y: -0.027, r: 0.0073, reach: 0.84 }, // Pinky
    ];
    for (const sp of fingerSpecs) {
      const mcp = new THREE.Mesh(new THREE.SphereGeometry(sp.r * 1.12, 12, 10), skinMat);
      mcp.position.set(side * 0.022, sp.y, chainZ - 0.008);
      g.add(mcp);

      const fCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.022, sp.y, chainZ - 0.006),
        new THREE.Vector3(side * 0.015, sp.y, chainZ - 0.024),
        new THREE.Vector3(-side * 0.004, sp.y, chainZ - 0.025),
        new THREE.Vector3(-side * 0.019 * sp.reach, sp.y - 0.001, chainZ - 0.009),
        new THREE.Vector3(-side * 0.016 * sp.reach, sp.y - 0.002, chainZ + 0.012),
      ]);
      const fTube = new THREE.Mesh(new THREE.TubeGeometry(fCurve, 16, sp.r, 12, false), skinMat);
      g.add(fTube);

      const tipPos = fCurve.getPoint(1.0);
      const tipPad = new THREE.Mesh(new THREE.SphereGeometry(sp.r * 0.92, 10, 8), skinMat);
      tipPad.position.copy(tipPos);
      g.add(tipPad);

      const nailPlate = new THREE.Mesh(
        new THREE.CylinderGeometry(sp.r * 0.54, sp.r * 0.60, 0.0085, 10, 1, false, -Math.PI * 0.4, Math.PI * 0.8),
        nailMat
      );
      nailPlate.scale.set(0.95, 1.0, 0.50);
      nailPlate.rotation.z = Math.PI * 0.5;
      nailPlate.rotation.y = side * 0.28;
      nailPlate.position.set(tipPos.x - side * 0.003, tipPos.y, tipPos.z + 0.003);
      g.add(nailPlate);
    }

    // Opposable thumb firmly rooted at lower-inner thenar muscle, wrapping cleanly in front of the grip!
    const thenar = new THREE.Mesh(new THREE.SphereGeometry(0.0155, 12, 10), skinMat);
    thenar.scale.set(0.84, 1.16, 0.90);
    thenar.position.set(side * 0.021, -0.016, chainZ + 0.028);
    g.add(thenar);

    const thumbCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.021, -0.014, chainZ + 0.028),
      new THREE.Vector3(side * 0.013, 0.004, chainZ + 0.032),
      new THREE.Vector3(side * 0.001, 0.019, chainZ + 0.028),
      new THREE.Vector3(-side * 0.011, 0.024, chainZ + 0.021),
    ]);
    const thumbTube = new THREE.Mesh(new THREE.TubeGeometry(thumbCurve, 14, 0.0088, 12, false), skinMat);
    g.add(thumbTube);

    const tTip = thumbCurve.getPoint(1.0);
    const tCap = new THREE.Mesh(new THREE.SphereGeometry(0.0083, 10, 8), skinMat);
    tCap.position.copy(tTip);
    g.add(tCap);

    const tNail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0058, 0.0064, 0.0095, 10, 1, false, -Math.PI * 0.4, Math.PI * 0.8),
      nailMat
    );
    tNail.scale.set(0.95, 1.0, 0.50);
    tNail.rotation.z = side * 0.72;
    tNail.position.set(tTip.x - side * 0.001, tTip.y + 0.002, tTip.z + 0.003);
    g.add(tNail);

    // Slim fitted wristwatch hugging exact LEFT forearm curve (dark strap + visible brushed case & dial!)
    if (side === -1) {
      const watchT = 0.56;
      const wCenter = forearmCurve.getPointAt(watchT);
      const wTan = forearmCurve.getTangentAt(watchT).normalize();
      const watchQuat = new THREE.Quaternion().setFromUnitVectors(upY, wTan);
      const watchGrp = new THREE.Group();
      watchGrp.position.copy(wCenter);
      watchGrp.quaternion.copy(watchQuat);

      const strapMatW = new THREE.MeshStandardMaterial({ color: '#1F2329', roughness: 0.72, metalness: 0.15 });
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0258, 0.0268, 0.015, 24, 1, true), strapMatW);
      band.scale.set(0.96, 1.0, 1.06);
      band.material.side = THREE.DoubleSide;
      watchGrp.add(band);

      // Brushed steel watch case sitting flush on top (outer-dorsal side facing viewer!)
      const caseBody = new THREE.Mesh(new THREE.CylinderGeometry(0.0165, 0.0165, 0.007, 22), chainGripMat);
      caseBody.position.set(0, 0.0, 0.0265);
      caseBody.rotation.set(Math.PI * 0.5, 0, 0);
      watchGrp.add(caseBody);
      const dial = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0138, 0.0138, 0.008, 22),
        new THREE.MeshPhysicalMaterial({ color: '#0B1220', roughness: 0.10, metalness: 0.40, clearcoat: 0.94 })
      );
      dial.position.set(0, 0.0, 0.0272);
      dial.rotation.set(Math.PI * 0.5, 0, 0);
      watchGrp.add(dial);
      g.add(watchGrp);
    }

    // Ribbed dark cotton hoodie cuff strictly aligned along armDir embracing the bare forearm!
    const cuffMat = new THREE.MeshStandardMaterial({ color: '#22272B', roughness: 0.92 });
    const cuffLen = pCuffEnd.distanceTo(pCuffStart);
    const hoodieCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.0445, cuffLen + 0.018, 22), cuffMat);
    hoodieCuff.position.copy(pCuffStart).lerp(pCuffEnd, 0.5);
    hoodieCuff.quaternion.copy(armQuat);
    g.add(hoodieCuff);
    return g;
  };

  const makeRealisticHand = (side: number): THREE.Group => {
    const g = new THREE.Group();
    // Knuckle-padded tactical glove back
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.044, 0.072), gloveMat);
    back.position.set(0, 0.006, -0.008);
    g.add(back);
    const knuckleGuard = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.014, 0.056, 4, 8),
      strapMat
    );
    knuckleGuard.rotation.z = Math.PI * 0.5;
    knuckleGuard.position.set(0, 0.024, -0.032);
    g.add(knuckleGuard);

    // 4 articulated curled leather fingers gripping rope / bar
    for (let f = 0; f < 4; f++) {
      const fx = -0.027 + f * 0.018;
      const prox = new THREE.Mesh(new THREE.CapsuleGeometry(0.0085, 0.028, 4, 8), gloveMat);
      prox.position.set(fx, 0.016, -0.046);
      prox.rotation.x = Math.PI * 0.38;
      g.add(prox);
      const dist = new THREE.Mesh(new THREE.CapsuleGeometry(0.0078, 0.022, 4, 8), strapMat);
      dist.position.set(fx, 0.004, -0.062);
      dist.rotation.x = Math.PI * 0.65;
      g.add(dist);
    }

    // Opposable thumb wrapping inward
    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.0095, 0.032, 4, 8), gloveMat);
    thumb.position.set(-side * 0.044, 0.006, -0.022);
    thumb.rotation.set(0.35, 0, side * 0.72);
    g.add(thumb);

    // Wrist velcro strap
    const wristStrap = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.041, 0.032, 14), strapMat);
    wristStrap.rotation.x = Math.PI * 0.45;
    wristStrap.position.set(0, -0.012, 0.036);
    g.add(wristStrap);
    return g;
  };

  const leftArmGroup = new THREE.Group();
  const rightArmGroup = new THREE.Group();
  root.add(leftArmGroup, rightArmGroup);

  const attachAnatomicalArm = (
    target: THREE.Group,
    side: number,
    wristPos: THREE.Vector3
  ) => {
    const elbow = isRealDay1
      ? new THREE.Vector3(side * 0.21, -0.44, -0.34)
      : new THREE.Vector3(side * 0.34, -0.44, -0.42);
    const shoulder = isRealDay1
      ? new THREE.Vector3(side * 0.34, -0.78, -0.08)
      : new THREE.Vector3(side * 0.46, -0.78, -0.1);

    const buildSegment = (
      p0: THREE.Vector3,
      p1: THREE.Vector3,
      rTop: number,
      rBot: number
    ) => {
      const dir = new THREE.Vector3().subVectors(p1, p0);
      const len = dir.length();
      const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, len, 14), jacketMat);
      seg.position.copy(mid);
      seg.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize());
      target.add(seg);
    };

    if (isRealDay1) {
      // Single continuous softly-tapered organic hoodie sleeve emerging cleanly from cuff to elbow to shoulder
      const sleeveStart = wristPos.clone().add(new THREE.Vector3(side * 0.044, -0.068, 0.118));
      const sleeveMid = wristPos.clone().add(new THREE.Vector3(side * 0.068, -0.155, 0.225));
      const sleeveElbow = new THREE.Vector3(side * 0.305, -0.36, -0.26);
      const sleeveShoulder = new THREE.Vector3(side * 0.36, -0.68, -0.04);
      const sleeveCurve = new THREE.CatmullRomCurve3([sleeveStart, sleeveMid, sleeveElbow, sleeveShoulder]);
      const sleeveGeo = new THREE.TubeGeometry(sleeveCurve, 28, 0.056, 16, false);
      // Taper sleeve organically from fitted cuff (0.80×) to broad shoulder (1.42×) with gentle fabric folds
      const sPos = sleeveGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < sPos.count; i++) {
        const ringIdx = Math.floor(i / 17);
        const t = ringIdx / 28;
        const center = sleeveCurve.getPointAt(clamp(t, 0, 1));
        const scale = 0.78 + t * 0.64 + Math.sin(t * Math.PI * 5.0) * 0.025;
        sPos.setXYZ(
          i,
          center.x + (sPos.getX(i) - center.x) * scale,
          center.y + (sPos.getY(i) - center.y) * scale,
          center.z + (sPos.getZ(i) - center.z) * scale
        );
      }
      sleeveGeo.computeVertexNormals();
      const sleeveMesh = new THREE.Mesh(sleeveGeo, hoodieMat);
      target.add(sleeveMesh);
    } else {
      buildSegment(wristPos, elbow, 0.036, 0.048);
      buildSegment(elbow, shoulder, 0.048, 0.068);
    }
  };

  const leftHand = isRealDay1 ? makeRealBareHand(-1) : makeRealisticHand(-1);
  const rightHand = isRealDay1 ? makeRealBareHand(1) : makeRealisticHand(1);
  leftArmGroup.add(leftHand);
  rightArmGroup.add(rightHand);

  const gripBar = new THREE.Group();
  const barMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.92, 16), barMat);
  barMesh.rotation.z = Math.PI / 2;
  gripBar.add(barMesh);
  for (const s of [-0.34, 0.34]) {
    const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.024, 14), metalMat);
    flange.rotation.z = Math.PI / 2;
    flange.position.x = s;
    gripBar.add(flange);
  }
  root.add(gripBar);

  // Realistic tapered trousers & textured athletic shoes with rubber toe cap & tread
  const legsGroup = new THREE.Group();
  const accentMat = new THREE.MeshStandardMaterial({
    color: ep.palette.accent,
    roughness: 0.45,
  });
  const legsArr: THREE.Group[] = [];
  if (isRealDay1) {
    // Realistic weathered oak/rubber swing seat peeking beneath hips for authentic grounded feel!
    const seatMat = new THREE.MeshStandardMaterial({ color: '#1E242B', roughness: 0.78, metalness: 0.12 });
    const seatEdge = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.032, 0.24), seatMat);
    seatEdge.position.set(0, -0.52, -0.22);
    root.add(seatEdge);
    const seatTrimMat = new THREE.MeshStandardMaterial({ color: '#94A3B8', roughness: 0.34, metalness: 0.85 });
    for (const sx of [-0.27, 0.27]) {
      const brk = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.046, 0.072), seatTrimMat);
      brk.position.set(sx, -0.505, -0.21);
      root.add(brk);
      const triPin = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.006, 8, 14), seatTrimMat);
      triPin.position.set(sx, -0.475, -0.21);
      root.add(triPin);
    }
  }

  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    if (isRealDay1) {
      // Sculpted organic thigh -> knee -> calf -> cuffed ankle jean silhouette (LatheGeometry!)
      const jeanProfile = [
        new THREE.Vector2(0.052, -0.28), // Ankle hem
        new THREE.Vector2(0.058, -0.22),
        new THREE.Vector2(0.066, -0.10), // Calf curve
        new THREE.Vector2(0.063, 0.01),  // Knee
        new THREE.Vector2(0.072, 0.10),
        new THREE.Vector2(0.090, 0.28),  // Full thigh
        new THREE.Vector2(0.102, 0.44),
        new THREE.Vector2(0.108, 0.58),  // Upper hip bridge (zero bottom edge cut-off)
      ];
      const jeanGeo = new THREE.LatheGeometry(jeanProfile, 18);
      const jeanLeg = new THREE.Mesh(jeanGeo, denimMat);
      jeanLeg.rotation.x = Math.PI * 0.48;
      jeanLeg.position.set(0, 0.018, -0.12);
      leg.add(jeanLeg);

      // Folded turned-up denim cuff + subtle indigo underside
      const cuffUndersideMat = new THREE.MeshStandardMaterial({ color: '#6E85A3', roughness: 0.9 });
      const foldedCuff = new THREE.Mesh(new THREE.TorusGeometry(0.053, 0.011, 8, 18), cuffUndersideMat);
      foldedCuff.rotation.x = Math.PI * 0.02;
      foldedCuff.position.set(0, -0.008, -0.39);
      leg.add(foldedCuff);

      // Ribbed white crew sock peeking out between denim cuff and sneaker collar
      const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.047, 0.065, 16), sockMat);
      sock.rotation.x = Math.PI * 0.48;
      sock.position.set(0, -0.014, -0.43);
      leg.add(sock);

      // Layered realistic low-top sneaker (10+ parts: outsole, foxing, midsole, normal-mapped leather quarter, suede toe cap, heel tab, eyelets, cross laces, bow!)
      const leatherWhiteMat = new THREE.MeshStandardMaterial({
        color: '#EFECE5',
        normalMap: leather.normalMap,
        normalScale: new THREE.Vector2(0.35, 0.35),
        roughness: 0.48,
        metalness: 0.04,
      });
      const suedeSlateMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.92, metalness: 0.0 });
      const heelTabMat = new THREE.MeshStandardMaterial({ color: '#D95D24', roughness: 0.55 });
      const gumSoleMat = new THREE.MeshStandardMaterial({ color: '#8A5A3C', roughness: 0.88 });
      const midsoleMat = new THREE.MeshStandardMaterial({ color: '#E5E2D9', roughness: 0.72 });
      const laceMat = new THREE.MeshStandardMaterial({ color: '#F8F7F4', roughness: 0.86 });

      const shoeGrp = new THREE.Group();
      shoeGrp.position.set(0, -0.018, -0.52);
      shoeGrp.rotation.x = 0.28;
      // Gum rubber outsole rim
      const outsole = new THREE.Mesh(new THREE.CapsuleGeometry(0.050, 0.156, 6, 14), gumSoleMat);
      outsole.rotation.x = Math.PI * 0.5;
      outsole.scale.set(1.06, 1.0, 0.20);
      outsole.position.set(0, -0.042, 0.0);
      shoeGrp.add(outsole);
      // Thick cream vulcanized midsole
      const midsole = new THREE.Mesh(new THREE.CapsuleGeometry(0.049, 0.155, 6, 14), midsoleMat);
      midsole.rotation.x = Math.PI * 0.5;
      midsole.scale.set(1.04, 1.0, 0.32);
      midsole.position.set(0, -0.028, 0.0);
      shoeGrp.add(midsole);
      // Fine black foxing stripe around midsole
      const foxing = new THREE.Mesh(new THREE.CapsuleGeometry(0.0496, 0.156, 4, 14), strapMat);
      foxing.rotation.x = Math.PI * 0.5;
      foxing.scale.set(1.048, 1.0, 0.07);
      foxing.position.set(0, -0.017, 0.0);
      shoeGrp.add(foxing);
      // White pebbled leather upper
      const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.145, 8, 14), leatherWhiteMat);
      upper.rotation.x = Math.PI * 0.5;
      upper.scale.set(1.0, 1.0, 0.72);
      upper.position.set(0, 0.002, 0.002);
      shoeGrp.add(upper);
      // Charcoal suede toe mudguard cap
      const toeCap = new THREE.Mesh(new THREE.SphereGeometry(0.047, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), suedeSlateMat);
      toeCap.scale.set(1.02, 0.72, 1.25);
      toeCap.position.set(0, -0.008, -0.068);
      shoeGrp.add(toeCap);
      // Padded suede ankle collar
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.041, 0.011, 8, 16), suedeSlateMat);
      collar.rotation.x = Math.PI * 0.44;
      collar.position.set(0, 0.024, 0.078);
      shoeGrp.add(collar);
      // Burnt orange heel tab
      const heelTab = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.032, 0.016), heelTabMat);
      heelTab.position.set(0, 0.014, 0.098);
      shoeGrp.add(heelTab);
      // Side panel accent stripes
      for (const st of [-1, 1]) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.016, 0.092), suedeSlateMat);
        stripe.position.set(st * 0.0445, 0.004, 0.005);
        stripe.rotation.y = st * 0.06;
        shoeGrp.add(stripe);
      }
      // Sleek low-profile tongue tucked neatly under criss-cross laces
      const tongue = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.032, 4, 8), leatherWhiteMat);
      tongue.scale.set(0.95, 0.55, 0.65);
      tongue.rotation.x = 0.55;
      tongue.position.set(0, 0.028, 0.045);
      shoeGrp.add(tongue);
      // Realistic criss-crossing braided laces + metal eyelets
      for (let l = 0; l < 4; l++) {
        const lz = 0.026 - l * 0.025;
        const ly = 0.036 - l * 0.0055;
        const laceA = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.056, 6), laceMat);
        laceA.position.set(0, ly, lz);
        laceA.rotation.set(0, 0.42, Math.PI * 0.5);
        shoeGrp.add(laceA);
        const laceB = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.056, 6), laceMat);
        laceB.position.set(0, ly + 0.002, lz);
        laceB.rotation.set(0, -0.42, Math.PI * 0.5);
        shoeGrp.add(laceB);
        for (const es of [-1, 1]) {
          const eyelet = new THREE.Mesh(new THREE.TorusGeometry(0.0048, 0.0014, 6, 10), chainGripMat);
          eyelet.position.set(es * 0.025, ly - 0.002, lz);
          eyelet.rotation.x = Math.PI * 0.5;
          shoeGrp.add(eyelet);
        }
      }
      // Tied bow loops resting naturally on top of tongue
      for (const bs of [-1, 1]) {
        const loop = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.003, 6, 12), laceMat);
        loop.position.set(bs * 0.017, 0.044, 0.036);
        loop.rotation.set(0.7, bs * 0.45, 0);
        shoeGrp.add(loop);
      }
      leg.add(shoeGrp);

      leg.position.set(side * 0.145, -0.43, -0.34);
      leg.rotation.x = -0.15;
      legsGroup.add(leg);
      legsArr.push(leg);
      continue;
    }
    // Thigh -> knee -> shin taper for natural seated POV
    const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.05, 0.56, 16), jacketMat);
    shin.rotation.x = Math.PI * 0.46;
    shin.position.set(0, 0.02, -0.14);
    leg.add(shin);

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.049, 0.052, 0.045, 14), strapMat);
    cuff.rotation.x = Math.PI * 0.46;
    cuff.position.set(0, -0.015, -0.41);
    leg.add(cuff);

    const shoeBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.046, 0.145, 8, 12), shoeMeshMat);
    shoeBody.rotation.x = Math.PI * 0.5;
    shoeBody.scale.set(1.0, 1.0, 0.72);
    shoeBody.position.set(0, -0.02, -0.52);
    leg.add(shoeBody);

    const sole = new THREE.Mesh(new THREE.CapsuleGeometry(0.049, 0.155, 6, 12), soleMat);
    sole.rotation.x = Math.PI * 0.5;
    sole.scale.set(1.04, 1.0, 0.28);
    sole.position.set(0, -0.054, -0.52);
    leg.add(sole);

    // Side accent logo strip + laces
    for (const st of [-1, 1]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.016, 0.1), accentMat);
      strip.position.set(st * 0.047, -0.02, -0.53);
      leg.add(strip);
    }
    for (let l = 0; l < 4; l++) {
      const lace = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.007, 0.009), soleMat);
      lace.position.set(0, 0.019 - l * 0.003, -0.47 - l * 0.028);
      leg.add(lace);
    }

    leg.position.set(side * 0.14, -0.44, -0.34);
    leg.rotation.x = ep.sceneType === 'drop' ? -0.38 : ep.sceneType === 'slide' || ep.sceneType === 'ice_slide' ? -0.04 : -0.15;
    legsGroup.add(leg);
    legsArr.push(leg);
  }
  root.add(legsGroup);

  // Racing skis (for ski jump)
  const skisGroup = new THREE.Group();
  const skiMat = new THREE.MeshPhysicalMaterial({
    color: ep.palette.accent,
    roughness: 0.18,
    metalness: 0.35,
    clearcoat: 0.9,
  });
  for (const side of [-1, 1]) {
    const ski = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 1.68), skiMat);
    ski.position.set(side * 0.14, -0.48, -1.06);
    skisGroup.add(ski);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.22), soleMat);
    tip.position.set(side * 0.14, -0.41, -1.96);
    tip.rotation.x = 0.55;
    skisGroup.add(tip);
  }
  root.add(skisGroup);

  const isSwing =
    ep.sceneType === 'swing' || ep.sceneType === 'pendulum' || ep.sceneType === 'bungee';
  const isSlide = ep.sceneType === 'slide' || ep.sceneType === 'ice_slide';
  // Never put a floating metal bar on a water slide!
  const showBar =
    ep.sceneType === 'coaster' ||
    ep.sceneType === 'tunnel' ||
    ep.sceneType === 'zipline';
  const showSkis = ep.sceneType === 'ski';

  gripBar.visible = showBar;
  skisGroup.visible = showSkis;
  legsGroup.visible = isSwing || isSlide || ep.sceneType === 'drop' || ep.sceneType === 'trampoline';
  // Arms crossed on chest during steep water-slide POV (no floating wrists at screen edges)
  const showArms = !isSlide;
  leftArmGroup.visible = showArms;
  rightArmGroup.visible = showArms;
  leftHand.visible = showArms;
  rightHand.visible = showArms;

  const leftWrist = new THREE.Vector3();
  const rightWrist = new THREE.Vector3();

  if (isSwing) {
    if (isRealDay1) {
      leftWrist.set(-0.242, -0.10, -0.58);
      rightWrist.set(0.242, -0.10, -0.58);
    } else {
      leftWrist.set(-0.26, -0.17, -0.68);
      rightWrist.set(0.26, -0.17, -0.68);
    }
  } else if (isSlide) {
    // Hands resting naturally just inside lower corners for clean flume POV
    leftWrist.set(-0.28, -0.36, -0.56);
    rightWrist.set(0.28, -0.36, -0.56);
  } else if (showBar) {
    // Lower lap bar so it frames the bottom naturally instead of blocking the drop!
    gripBar.position.set(0, -0.37, -0.66);
    leftWrist.set(-0.22, -0.37, -0.66);
    rightWrist.set(0.22, -0.37, -0.66);
  } else if (showSkis) {
    leftWrist.set(-0.30, -0.36, -0.68);
    rightWrist.set(0.30, -0.36, -0.68);
  } else if (ep.sceneType === 'drop') {
    // Natural wide balance arms slightly lower in frame (animated on bounce/jump!)
    leftWrist.set(-0.44, -0.36, -0.48);
    rightWrist.set(0.44, -0.36, -0.48);
  } else if (ep.sceneType === 'trampoline') {
    // Wide natural jumping arms (never stiff vertical sticks in center!)
    leftWrist.set(-0.48, -0.34, -0.44);
    rightWrist.set(0.48, -0.34, -0.44);
  } else {
    leftWrist.set(-0.32, -0.30, -0.64);
    rightWrist.set(0.32, -0.30, -0.64);
  }

  leftHand.position.copy(leftWrist);
  rightHand.position.copy(rightWrist);
  attachAnatomicalArm(leftArmGroup, -1, leftWrist);
  attachAnatomicalArm(rightArmGroup, 1, rightWrist);

  // Compact brushed-steel D-ring shackles right above gloved wrists (world-space rope anchor!)
  const leftShackle = new THREE.Mesh(
    new THREE.TorusGeometry(0.024, 0.0065, 8, 16),
    metalMat
  );
  // On Day 01 the anchor sits right INSIDE the bare fist's steel grip link!
  leftShackle.position.set(leftWrist.x, leftWrist.y + (isRealDay1 ? 0.0 : 0.032), leftWrist.z + (isRealDay1 ? -0.026 : 0));
  leftShackle.visible = isSwing && !isRealDay1;
  leftArmGroup.add(leftShackle);

  const rightShackle = new THREE.Mesh(
    new THREE.TorusGeometry(0.024, 0.0065, 8, 16),
    metalMat
  );
  rightShackle.position.set(rightWrist.x, rightWrist.y + (isRealDay1 ? 0.0 : 0.032), rightWrist.z + (isRealDay1 ? -0.026 : 0));
  rightShackle.visible = isSwing && !isRealDay1;
  rightArmGroup.add(rightShackle);

  return {
    root,
    leftArmGroup,
    rightArmGroup,
    leftWrist,
    rightWrist,
    leftLeg: legsArr[0],
    rightLeg: legsArr[1],
    legsGroup,
    gripBar,
    skisGroup,
    leftShackle,
    rightShackle,
    isRealDay1,
  };
}

/* -------------------------------------------------------------------------- */
/* WORLD-UP U-CHANNEL WATER SLIDE (NEVER TWISTS!)                             */
/* -------------------------------------------------------------------------- */

function createUChannelGeometry(
  curve: THREE.CatmullRomCurve3,
  tubularSegments: number,
  radius: number,
  radialSegments: number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const arcSpan = Math.PI * 1.14;
  const startAngle = -Math.PI * 1.07;

  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    const p = curve.getPointAt(t);
    const T = curve.getTangentAt(t).normalize();
    right.crossVectors(T, _up);
    if (right.lengthSq() < 0.0001) right.set(1, 0, 0);
    right.normalize();
    up.crossVectors(right, T).normalize();

    for (let j = 0; j <= radialSegments; j++) {
      const v = j / radialSegments;
      const ang = startAngle + v * arcSpan;
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);
      positions.push(
        p.x + radius * (cos * right.x + sin * up.x),
        p.y + radius * (cos * right.y + sin * up.y),
        p.z + radius * (cos * right.z + sin * up.z)
      );
      uvs.push(t * 32, v);
    }
  }

  const stride = radialSegments + 1;
  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export interface CityPhotoAssets {
  brickFacade?: HTMLImageElement | null;
  glassFacade?: HTMLImageElement | null;
  stoneFacade?: HTMLImageElement | null;
  rooftop?: HTMLImageElement | null;
  duskHorizon?: HTMLImageElement | null;
  parkGrass?: HTMLImageElement | null;
}

export interface Pov3DController {
  renderAt: (timeSec: number) => EpisodeRuntimeState;
  ready?: () => Promise<void>;
  dispose: () => void;
  isSoftwareGl: boolean;
}

/* -------------------------------------------------------------------------- */
/* MAIN REAL-3D THREE.JS CONTROLLER                                           */
/* -------------------------------------------------------------------------- */

export function createPov3DController(
  webglCanvas: HTMLCanvasElement,
  hudCanvas: HTMLCanvasElement,
  ep: JanuaryEpisode,
  width: number,
  height: number,
  photoAssets?: CityPhotoAssets
): Pov3DController {
  const isSoftwareGl = detectSoftwareWebGL();
  const maxAniso = isSoftwareGl ? 1 : 8;
  const isManhattanDusk = ep.day === 1 && ep.environment === 'city';

  const renderer = new THREE.WebGLRenderer({
    canvas: webglCanvas,
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.setSize(width, height, false);
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = isManhattanDusk
    ? 0.90
    : ep.environment === 'city'
      ? 0.76
      : ep.environment === 'ocean' || ep.environment === 'alpine' || ep.environment === 'park'
        ? 0.85
        : 0.96;
  renderer.shadowMap.enabled = !isSoftwareGl;

  const scene = new THREE.Scene();
  const fogHex = isManhattanDusk
    ? '#C19FA9' // Dusty blush-lavender Manhattan sunset haze
    : ep.environment === 'city'
      ? '#B4D1EE'
      : ep.environment === 'ocean'
        ? '#8FD3F4'
        : ep.environment === 'alpine'
          ? '#CBE6FA'
          : ep.environment === 'park'
            ? '#C6E6FB'
            : ep.palette.skyHorizon;
  scene.fog = new THREE.FogExp2(
    new THREE.Color(fogHex),
    ep.environment === 'neon'
      ? 0.0038
      : isManhattanDusk
        ? 0.00054
        : ep.environment === 'city'
          ? 0.00062
          : ep.environment === 'alpine'
            ? 0.00052
            : ep.environment === 'park'
              ? 0.00048
              : 0.00072
  );

  const camera = new THREE.PerspectiveCamera(84, width / height, 0.08, 4600);
  camera.rotation.order = 'YXZ';
  scene.add(camera);
  if (ep.day === 1) {
    // Grounded dusk sunset bounce on bare hands, chains, jeans & sneakers (zero studio flash!)
    const povFill = new THREE.DirectionalLight('#FFD0A8', 0.16);
    povFill.position.set(1.8, 1.4, 1.5);
    camera.add(povFill);
    const povRim = new THREE.DirectionalLight('#9BB6DC', 0.24);
    povRim.position.set(-1.6, 0.8, -1.6);
    camera.add(povRim);
  }

  const textures: THREE.Texture[] = [];
  const registerTex = <T extends THREE.Texture>(t: T): T => {
    t.anisotropy = Math.min(maxAniso, renderer.capabilities.getMaxAnisotropy());
    textures.push(t);
    return t;
  };
  const makePhotoTex = (img?: HTMLImageElement | null, rx = 1, ry = 1, mirrorX = false): THREE.Texture | null => {
    if (!img) return null;
    const t = new THREE.Texture(img);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = mirrorX ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.needsUpdate = true;
    return registerTex(t);
  };

  // Crisp physical dusk sky dome / Preetham atmosphere (zero paid APIs!)
  const atmosphere = setupRealisticAtmosphere(scene, ep);

  // Subtle ambient bounce when on CPU SwiftShader
  if (isSoftwareGl && !isManhattanDusk) {
    const fillLight = new THREE.HemisphereLight('#DDF0FF', '#64748B', 0.22);
    scene.add(fillLight);
  }
  // Golden-hour outdoor sky/city IBL cubemap reflections (100% free equirectangular PMREM!)
  if (ep.environment === 'city' || !isSoftwareGl) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const equiTex = makeOutdoorCityEnvTexture(isManhattanDusk);
    const envTex = pmrem.fromEquirectangular(equiTex).texture;
    scene.environment = envTex;
    textures.push(envTex);
    equiTex.dispose();
    pmrem.dispose();
  }

  // Calibrated dusk sunset lighting: warm peach low sun vs deep cool indigo street-canyon shadows!
  const keyLight = new THREE.DirectionalLight(
    isManhattanDusk
      ? '#FFB07B'
      : ep.environment === 'city'
        ? '#FFF1D4'
        : ep.environment === 'ice'
          ? '#D6F0FF'
          : '#FFF7E6',
    isManhattanDusk ? 2.75 : ep.environment === 'city' ? 2.05 : ep.environment === 'ice' ? 1.5 : 2.35
  );
  keyLight.position.copy(atmosphere.sunDir).multiplyScalar(520);
  scene.add(keyLight);

  const hemiLight = new THREE.HemisphereLight(
    isManhattanDusk ? '#92A4CC' : ep.environment === 'city' ? '#7AB6F5' : ep.palette.skyMid,
    isManhattanDusk ? '#161C34' : ep.environment === 'city' ? '#4C5A6B' : ep.palette.ground,
    isManhattanDusk ? 0.88 : ep.environment === 'city' ? 0.85 : 1.05
  );
  scene.add(hemiLight);

  const rimLight = new THREE.DirectionalLight(
    isManhattanDusk ? '#7D9AC4' : '#B8DCFF',
    isManhattanDusk ? 0.45 : 0.65
  );
  rimLight.position.set(-220, 140, -180);
  scene.add(rimLight);

  // Deterministic symplectic Euler-Cromer pendulum physics track (grounded 244m swing arc!)
  const isPendulumScene =
    ep.sceneType === 'swing' || ep.sceneType === 'pendulum' || ep.sceneType === 'bungee';
  const pendulumRodLen =
    ep.day === 1 && ep.sceneType === 'swing'
      ? 289
      : ep.environment === 'space'
        ? 130
        : 88;
  const pendulumTrack: PendulumTrack | null = isPendulumScene
    ? buildPendulumTrack(ep.durationSec, ep.day === 1 ? 48 : pendulumRodLen * 0.34, 60)
    : null;
  const pivotWorld = new THREE.Vector3(
    0,
    ep.day === 1 && ep.sceneType === 'swing'
      ? 260
      : ep.environment === 'space'
        ? 235
        : ep.sceneType === 'bungee'
          ? 230
          : 210,
    0
  );

  // Animated state references
  let animatedWaterUniforms: { uTime: { value: number } } | null = null;
  let trackCurve: THREE.CatmullRomCurve3 | null = null;
  const dynamicRingMeshes: THREE.Mesh[] = [];
  const beaconMeshes: THREE.Mesh[] = [];
  const cableMeshes: THREE.Mesh[] = [];
  const chainLinkMeshes: THREE.InstancedMesh[] = [];
  const chainUpperMeshes: THREE.InstancedMesh[] = [];
  const lowerChainMeshes: THREE.InstancedMesh[] = [];
  const CHAIN_NEAR_LINKS = 160; // First ~13.6m right in front of rider in full 3D link detail!
  const CHAIN_UPPER_LINKS = 95; // Continuous heavy upper links up to overhead gantry sheaves!
  let gantryGroup: THREE.Group | null = null;
  let divingBoards: THREE.Mesh[] = [];
  let trampMatMesh: THREE.Mesh | null = null;
  let bungeeCordMesh: THREE.Mesh | null = null;
  let bungeeAnchorWorld = new THREE.Vector3(0, 232, -4.5);
  let movingCarsMesh: THREE.InstancedMesh | null = null;
  let movingCarsCabinMesh: THREE.InstancedMesh | null = null;
  let movingCarHeadlights: THREE.InstancedMesh | null = null;
  let movingCarTaillights: THREE.InstancedMesh | null = null;
  const movingCarsMeta: Array<{ x: number; z0: number; dir: number; speed: number; laneY: number }> = [];

  /* --- ENVIRONMENT GEOMETRY --- */
  const env = ep.environment;

  if (env === 'ocean') {
    const seaGeo = new THREE.PlaneGeometry(5200, 5200, 96, 96);
    seaGeo.rotateX(-Math.PI / 2);
    const uTime = { value: 0 };
    animatedWaterUniforms = { uTime };
    const seaMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime,
        uSunDir: { value: atmosphere.sunDir.clone() },
        uDeep: { value: new THREE.Color('#033F6B') },
        uShallow: { value: new THREE.Color('#0BA2C4') },
        uSun: { value: new THREE.Color('#FFF5D8') },
      },
      vertexShader: `
        uniform float uTime;
        varying vec3 vWorldPos;
        void main() {
          vec3 p = position;
          p.y += sin(p.x * 0.022 + uTime * 1.1) * 0.42 + cos(p.z * 0.019 - uTime * 0.95) * 0.36;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform vec3 uSun;
        varying vec3 vWorldPos;
        void main() {
          vec2 xz = vWorldPos.xz;
          // Smooth multi-octave analytical wave normal (zero faceted vertex highlights!)
          float w1 = 0.045;
          float w2 = 0.095;
          float w3 = 0.21;
          float dx = cos(xz.x * w1 + uTime * 1.15) * 0.14
                   + cos((xz.x * 0.8 + xz.y * 0.6) * w2 - uTime * 1.45) * 0.09
                   + sin((xz.x * 0.5 - xz.y * 0.85) * w3 + uTime * 2.1) * 0.055;
          float dz = sin(xz.y * w1 * 1.1 - uTime * 0.9) * 0.13
                   + sin((xz.x * 0.6 - xz.y * 0.8) * w2 + uTime * 1.3) * 0.085
                   + cos((xz.x * 0.85 + xz.y * 0.5) * w3 - uTime * 1.9) * 0.05;
          vec3 n = normalize(vec3(-dx, 1.0, -dz));
          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float fres = pow(1.0 - max(dot(viewDir, n), 0.0), 3.6);
          float swell = sin(xz.x * w1 + uTime * 1.15) * cos(xz.y * w1 - uTime * 0.9) * 0.5 + 0.5;
          vec3 col = mix(uDeep, uShallow, swell * 0.36 + fres * 0.48);

          // Crisp sunlit water glints
          vec3 h = normalize(normalize(uSunDir) + viewDir);
          float spec = pow(max(dot(n, h), 0.0), 180.0);
          float broad = pow(max(dot(n, h), 0.0), 22.0);
          col += uSun * (spec * 1.6 + broad * 0.16);

          // Gentle distant horizon atmospheric blend
          float dist = length(cameraPosition.xz - xz);
          col = mix(col, vec3(0.70, 0.88, 0.97), smoothstep(650.0, 2200.0, dist));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const sea = new THREE.Mesh(seaGeo, seaMat);
    sea.position.y = -32;
    scene.add(sea);

    // Smooth tropical volcanic islands with sandy beach collar & white surf halo
    const hillMat = new THREE.MeshStandardMaterial({ color: '#1F7A3E', roughness: 0.88, metalness: 0.0 });
    const hillDarkMat = new THREE.MeshStandardMaterial({ color: '#14532D', roughness: 0.92, metalness: 0.0 });
    const sandMat = new THREE.MeshStandardMaterial({ color: '#F3DCA8', roughness: 0.95 });
    const surfMat = new THREE.MeshBasicMaterial({ color: '#E6FAFF', transparent: true, opacity: 0.42, depthWrite: false });
    const reefMat = new THREE.MeshBasicMaterial({ color: '#14B8A6', transparent: true, opacity: 0.28, depthWrite: false });

    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2 + 0.25;
      const dist = 540 + seeded(i * 19 + ep.day) * 740;
      const rx = 85 + seeded(i * 11) * 110;
      const rz = 65 + seeded(i * 17) * 90;
      const hIsl = 32 + seeded(i * 23) * 46;
      const isl = new THREE.Group();
      const maxR = Math.max(rx, rz);
      const reef = new THREE.Mesh(new THREE.CircleGeometry(maxR * 1.5, 28), reefMat);
      reef.rotation.x = -Math.PI / 2;
      reef.position.y = -31.82;
      const surf = new THREE.Mesh(new THREE.RingGeometry(maxR * 1.03, maxR * 1.15, 28), surfMat);
      surf.rotation.x = -Math.PI / 2;
      surf.position.y = -31.72;
      const beach = new THREE.Mesh(new THREE.CylinderGeometry(maxR * 0.86, maxR * 1.03, 7.5, 24), sandMat);
      beach.scale.set(rx / maxR, 1, rz / maxR);
      beach.position.y = -29.8;
      // Lush multi-peak volcanic island silhouette (reads dramatically from 200m+ above!)
      const domeGeo = new THREE.SphereGeometry(1, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5);
      const dome = new THREE.Mesh(domeGeo, hillMat);
      dome.scale.set(rx * 0.82, hIsl, rz * 0.82);
      dome.position.y = -27.5;
      const subPeak = new THREE.Mesh(domeGeo, hillDarkMat);
      subPeak.scale.set(rx * 0.48, hIsl * 0.72, rz * 0.48);
      subPeak.position.set(rx * 0.34, -27.5, -rz * 0.18);
      isl.add(reef, surf, beach, dome, subPeak);
      isl.position.set(Math.cos(ang) * dist, 0, Math.sin(ang) * dist - 420);
      scene.add(isl);
    }
    // Floating target bullseye splash ring + sleek rescue boats for dramatic scale reference!
    const bullseyeZ = ep.sceneType === 'drop' ? -28 : -1980;
    const bullseyeGroup = new THREE.Group();
    const bColors = ['#FFFFFF', '#EF4444', '#FFFFFF', '#EF4444'];
    const bRadii = [28, 21, 14, 7];
    for (let i = 0; i < bRadii.length; i++) {
      const ring = new THREE.Mesh(
        new THREE.CircleGeometry(bRadii[i], 40),
        new THREE.MeshBasicMaterial({ color: bColors[i], side: THREE.DoubleSide })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = -30.5 + i * 0.14;
      bullseyeGroup.add(ring);
    }
    const foamHalo = new THREE.Mesh(
      new THREE.RingGeometry(29, 36, 48),
      new THREE.MeshBasicMaterial({ color: '#E0F7FF', transparent: true, opacity: 0.55, depthWrite: false })
    );
    foamHalo.rotation.x = -Math.PI / 2;
    foamHalo.position.y = -30.55;
    bullseyeGroup.add(foamHalo);
    bullseyeGroup.position.set(0, 0, bullseyeZ);
    scene.add(bullseyeGroup);

    // Sleek patrol/rescue boats near bullseye for insane altitude reference
    const hullMat = new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.35 });
    const deckMat = new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.55 });
    const cabinMat = new THREE.MeshStandardMaterial({ color: '#EF4444', roughness: 0.4 });
    const boatOffsets = [
      { x: 56, z: bullseyeZ + 22, r: 0.6 },
      { x: -64, z: bullseyeZ - 14, r: -0.9 },
      { x: 42, z: bullseyeZ - 48, r: 2.3 },
    ];
    for (const bo of boatOffsets) {
      const boat = new THREE.Group();
      const hull = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.2, 16), hullMat);
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.4, 5.5), cabinMat);
      cabin.position.set(0, 2.1, -1);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.35, 6.2), deckMat);
      roof.position.set(0, 3.4, -1);
      const wake = new THREE.Mesh(
        new THREE.PlaneGeometry(5.5, 22),
        new THREE.MeshBasicMaterial({ color: '#FFFFFF', transparent: true, opacity: 0.25, depthWrite: false })
      );
      wake.rotation.x = -Math.PI / 2;
      wake.position.set(0, -0.8, 16);
      boat.add(hull, cabin, roof, wake);
      boat.position.set(bo.x, -31.0, bo.z);
      boat.rotation.y = bo.r;
      scene.add(boat);
    }
  } else if (env === 'city' || env === 'shaft') {
    // Real photographic Lower Manhattan golden-hour dusk (Day 1) or crisp procedural PBR city (other days)
    const streetMaps = isManhattanDusk ? makeDuskCityStreetMaps() : makeCityStreetMaps();
    registerTex(streetMaps.map);
    registerTex(streetMaps.normalMap);
    registerTex(streetMaps.roughnessMap);
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(840, 64),
      new THREE.MeshStandardMaterial({
        map: streetMaps.map,
        normalMap: streetMaps.normalMap,
        normalScale: new THREE.Vector2(isManhattanDusk ? 0.55 : 0.7, isManhattanDusk ? 0.55 : 0.7),
        roughnessMap: isManhattanDusk ? undefined : streetMaps.roughnessMap,
        roughness: isManhattanDusk ? 0.96 : 0.9,
        metalness: isManhattanDusk ? 0.02 : 0.08,
        envMapIntensity: isManhattanDusk ? 0.28 : 1.0,
      })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -40;
    scene.add(ground);

    // Photorealistic distant Manhattan / Hudson River / suspension bridge panorama cylinder (smooth top & bottom alpha feather!)
    if (isManhattanDusk && photoAssets?.duskHorizon) {
      const panoTex = makePhotoTex(photoAssets.duskHorizon, 2, 1, true);
      if (panoTex) {
        panoTex.wrapT = THREE.ClampToEdgeWrapping;
        const panoMat = new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          fog: false,
          side: THREE.BackSide,
          uniforms: {
            uMap: { value: panoTex },
          },
          vertexShader: `
            varying vec2 vUv;
            void main() {
              vUv = uv;
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
          `,
          fragmentShader: `
            uniform sampler2D uMap;
            varying vec2 vUv;
            void main() {
              vec3 c = texture2D(uMap, vUv).rgb;
              // Soft seamless fade into sky dome (top) and Hudson River surface (bottom)
              float aTop = smoothstep(1.0, 0.70, vUv.y);
              float aBot = smoothstep(0.0, 0.14, vUv.y);
              gl_FragColor = vec4(c, aTop * aBot * 0.96);
            }
          `,
        });
        const panoCyl = new THREE.Mesh(
          new THREE.CylinderGeometry(2450, 2450, 1850, 64, 1, true),
          panoMat
        );
        // Photo horizon line (~0.46) aligns with Manhattan waterfront y ≈ -34
        panoCyl.position.y = 40;
        panoCyl.rotation.y = Math.PI * 0.25;
        scene.add(panoCyl);
      }
    }

    if (env === 'city') {
      // Surrounding Hudson & East River Manhattan Island harbor water skirt reflecting dusk sky smoothly!
      const riverRing = new THREE.Mesh(
        new THREE.RingGeometry(820, 3600, 64),
        new THREE.MeshStandardMaterial({
          color: isManhattanDusk ? '#2C4261' : '#19496B',
          roughness: isManhattanDusk ? 0.30 : 0.14,
          metalness: isManhattanDusk ? 0.56 : 0.55,
          envMapIntensity: isManhattanDusk ? 0.85 : 1.35,
        })
      );
      riverRing.rotation.x = -Math.PI / 2;
      riverRing.position.y = -40.25;
      scene.add(riverRing);

      if (isManhattanDusk) {
        // Dark concrete Manhattan waterfront seawall bulkhead edge separating island from Hudson River
        const seawall = new THREE.Mesh(
          new THREE.RingGeometry(826, 845, 64),
          new THREE.MeshStandardMaterial({
            color: '#2D323E',
            roughness: 0.92,
            metalness: 0.08,
          })
        );
        seawall.rotation.x = -Math.PI / 2;
        seawall.position.y = -39.6;
        scene.add(seawall);
      }

      const photoGrassTex = isManhattanDusk ? makePhotoTex(photoAssets?.parkGrass, 4, 34, true) : null;
      if (photoGrassTex) {
        photoGrassTex.wrapT = THREE.MirroredRepeatWrapping;
      }
      const grassTex = photoGrassTex ?? registerTex(makeParkGrassTexture());
      const grassNormal = registerTex(makeParkGrassNormal());
      const stoneMaps = makeStoneWalkwayMaps();
      registerTex(stoneMaps.map);
      registerTex(stoneMaps.normalMap);

      const lawn = new THREE.Mesh(
        new THREE.BoxGeometry(88, 0.35, 920),
        new THREE.MeshStandardMaterial({
          map: grassTex,
          color: isManhattanDusk ? '#9BA08E' : '#FFFFFF',
          normalMap: grassNormal,
          normalScale: new THREE.Vector2(isManhattanDusk ? 0.55 : 0.85, isManhattanDusk ? 0.55 : 0.85),
          roughness: 0.94,
          metalness: 0.0,
        })
      );
      lawn.position.set(0, -39.82, 0);
      scene.add(lawn);

      const walkPath = new THREE.Mesh(
        new THREE.BoxGeometry(11.5, 0.44, 920),
        new THREE.MeshStandardMaterial({
          map: stoneMaps.map,
          color: isManhattanDusk ? '#8E929B' : '#FFFFFF',
          normalMap: stoneMaps.normalMap,
          normalScale: new THREE.Vector2(0.85, 0.85),
          roughness: 0.84,
          metalness: 0.04,
        })
      );
      walkPath.position.set(0, -39.77, 0);
      scene.add(walkPath);

      // Grand circular fountain plaza right at center under the swing gantry!
      const plazaRing = new THREE.Mesh(
        new THREE.CylinderGeometry(24, 24, 0.48, 36),
        new THREE.MeshStandardMaterial({
          color: isManhattanDusk ? '#8E8B8A' : '#D8D2C5',
          normalMap: stoneMaps.normalMap,
          normalScale: new THREE.Vector2(0.45, 0.45),
          roughness: 0.82,
        })
      );
      plazaRing.position.set(0, -39.76, 0);
      scene.add(plazaRing);
      const basinWallMat = new THREE.MeshStandardMaterial({
        color: isManhattanDusk ? '#8C929C' : '#CBD5E1',
        roughness: 0.56,
      });
      const basinWall = new THREE.Mesh(
        new THREE.TorusGeometry(11.5, 0.85, 10, 36),
        basinWallMat
      );
      basinWall.rotation.x = Math.PI / 2;
      basinWall.position.set(0, -39.05, 0);
      scene.add(basinWall);
      const fountainWater = new THREE.Mesh(
        new THREE.CircleGeometry(11.2, 36),
        new THREE.MeshStandardMaterial({
          color: isManhattanDusk ? '#2A435E' : '#18688C',
          roughness: isManhattanDusk ? 0.05 : 0.08,
          metalness: isManhattanDusk ? 0.84 : 0.60,
          envMapIntensity: isManhattanDusk ? 1.8 : 1.4,
        })
      );
      fountainWater.rotation.x = -Math.PI / 2;
      fountainWater.position.set(0, -39.25, 0);
      scene.add(fountainWater);
      // Multi-tiered granite pedestal & frothy central water spray plume
      const pedLower = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.2, 1.2, 24), basinWallMat);
      pedLower.position.set(0, -38.85, 0);
      const pedBowl = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 1.4, 0.8, 24), basinWallMat);
      pedBowl.position.set(0, -37.95, 0);
      const sprayMat = new THREE.MeshBasicMaterial({
        color: isManhattanDusk ? '#EEDCD8' : '#E8F7FF',
        transparent: true,
        opacity: isManhattanDusk ? 0.28 : 0.72,
      });
      const sprayCore = new THREE.Mesh(new THREE.SphereGeometry(0.95, 14, 10), sprayMat);
      sprayCore.scale.set(1.0, 1.85, 1.0);
      sprayCore.position.set(0, -36.8, 0);
      const sprayCrown = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.24, 8, 24), sprayMat);
      sprayCrown.rotation.x = Math.PI / 2;
      sprayCrown.position.set(0, -37.55, 0);
      const sprayMist = new THREE.Mesh(new THREE.TorusGeometry(3.3, 0.22, 8, 24), sprayMat);
      sprayMist.rotation.x = Math.PI / 2;
      sprayMist.position.set(0, -39.15, 0);
      scene.add(pedLower, pedBowl, sprayCore, sprayCrown, sprayMist);

      // Curb sidewalks flanking the wide park avenues
      const curbMat = new THREE.MeshStandardMaterial({
        color: isManhattanDusk ? '#555A68' : '#B8C0CA',
        roughness: 0.84,
      });
      for (const sx of [-48, 48]) {
        const curb = new THREE.Mesh(new THREE.BoxGeometry(8, 0.52, 940), curbMat);
        curb.position.set(sx, -39.74, 0);
        scene.add(curb);
      }

      // Lush normal-mapped multi-cluster 3D Central Park trees + soft ground AO discs!
      const foliageMaps = makeTreeFoliageMaps();
      registerTex(foliageMaps.map);
      registerTex(foliageMaps.normalMap);
      const barkNormal = registerTex(makeBarkNormalTexture());

      const trunkGeo = new THREE.CylinderGeometry(0.42, 0.72, 5.8, 8);
      const trunkMat = new THREE.MeshStandardMaterial({
        color: isManhattanDusk ? '#3B2C24' : '#5B4030',
        normalMap: barkNormal,
        normalScale: new THREE.Vector2(1.1, 1.1),
        roughness: 0.94,
      });
      const crownGeo = new THREE.IcosahedronGeometry(3.3, 2);
      const crownMat = new THREE.MeshStandardMaterial({
        map: foliageMaps.map,
        normalMap: foliageMaps.normalMap,
        normalScale: new THREE.Vector2(1.25, 1.25),
        color: isManhattanDusk ? '#8B8E7A' : '#FFFFFF',
        roughness: 0.90,
        metalness: 0.0,
      });
      const shadowGeo = new THREE.CircleGeometry(4.6, 12);
      shadowGeo.rotateX(-Math.PI / 2);
      const shadowMat = new THREE.MeshBasicMaterial({
        color: isManhattanDusk ? '#0F1320' : '#0D2612',
        transparent: true,
        opacity: isManhattanDusk ? 0.42 : 0.28,
        depthWrite: false,
      });

      const treeCoords: Array<[number, number, number]> = [];
      for (let tz = -420; tz <= 420; tz += 26) {
        if (Math.abs(tz) < 30) continue;
        for (const side of [-1, 1]) {
          treeCoords.push([
            side * (16 + seeded(tz * 7 + side) * 20),
            tz + (seeded(tz * 11 + side) - 0.5) * 6,
            0.95 + seeded(tz * 3 + side * 5) * 0.65,
          ]);
        }
      }
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCoords.length);
      const shadows = new THREE.InstancedMesh(shadowGeo, shadowMat, treeCoords.length);
      const crowns = new THREE.InstancedMesh(crownGeo, crownMat, treeCoords.length * 4);
      let cIdx = 0;
      for (let i = 0; i < treeCoords.length; i++) {
        const [tx, tz, sc] = treeCoords[i];
        _dummy.position.set(tx, -40 + 2.9 * sc, tz);
        _dummy.rotation.set(0, seeded(i * 5) * Math.PI, 0);
        _dummy.scale.setScalar(sc);
        _dummy.updateMatrix();
        trunks.setMatrixAt(i, _dummy.matrix);

        _dummy.position.set(tx + 0.9, -39.63, tz - 0.7);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.setScalar(sc * 1.18);
        _dummy.updateMatrix();
        shadows.setMatrixAt(i, _dummy.matrix);

        const lobeOffsets: Array<[number, number, number, number]> = [
          [0, 8.2 * sc, 0, sc * 1.26],
          [sc * 2.0, 6.4 * sc, sc * 1.1, sc * 0.92],
          [-sc * 1.9, 6.5 * sc, -sc * 1.0, sc * 0.90],
          [sc * 0.3, 6.2 * sc, -sc * 1.8, sc * 0.85],
        ];
        for (let l = 0; l < 4; l++) {
          const [ox, oy, oz, os] = lobeOffsets[l];
          _dummy.position.set(tx + ox, -40 + oy, tz + oz);
          _dummy.rotation.set(seeded(i + l) * 0.4, seeded(i * 3 + l) * 3.1, 0);
          _dummy.scale.set(os * 1.12, os * 0.86, os * 1.06);
          _dummy.updateMatrix();
          crowns.setMatrixAt(cIdx, _dummy.matrix);
          if (isManhattanDusk) {
            // Muted realistic golden-hour olive/sage canopies (zero neon cartoon green!)
            _color.setHSL(
              0.24 + seeded(i * 13 + l * 7) * 0.055,
              0.28,
              0.25 + l * 0.03 + seeded(i * 7 + l) * 0.11
            );
          } else {
            _color.setHSL(
              0.27 + seeded(i * 13 + l * 7) * 0.055,
              0.48,
              0.42 + l * 0.04 + seeded(i * 7 + l) * 0.14
            );
          }
          crowns.setColorAt(cIdx, _color);
          cIdx++;
        }
      }
      trunks.instanceMatrix.needsUpdate = true;
      shadows.instanceMatrix.needsUpdate = true;
      crowns.instanceMatrix.needsUpdate = true;
      if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
      trunks.computeBoundingSphere();
      shadows.computeBoundingSphere();
      crowns.computeBoundingSphere();
      scene.add(shadows, trunks, crowns);

      // Detailed 2-part moving NYC cars (metallic chassis + glass cabin + warm headlights & crimson taillights!)
      const carChassisGeo = new THREE.BoxGeometry(2.15, 0.72, 4.55);
      const carChassisMat = new THREE.MeshStandardMaterial({
        roughness: 0.24,
        metalness: 0.68,
        envMapIntensity: 1.35,
      });
      const carCabinGeo = new THREE.BoxGeometry(1.78, 0.58, 2.38);
      const carCabinMat = new THREE.MeshStandardMaterial({
        color: '#0D1320',
        roughness: 0.08,
        metalness: 0.86,
        envMapIntensity: 1.6,
      });
      const carCount = 64;
      movingCarsMesh = new THREE.InstancedMesh(carChassisGeo, carChassisMat, carCount);
      movingCarsCabinMesh = new THREE.InstancedMesh(carCabinGeo, carCabinMat, carCount);
      const carColors = ['#CBD5E1', '#262E3D', '#7F1D1D', '#1E3A5F', '#D9A720', '#111827', '#64748B'];
      for (let i = 0; i < carCount; i++) {
        const laneX = [-58, -53, 53, 58][i % 4];
        const dir = laneX > 0 ? -1 : 1;
        movingCarsMeta.push({
          x: laneX,
          z0: -440 + seeded(i * 19) * 880,
          dir,
          speed: 14 + seeded(i * 23) * 18,
          laneY: -39.42,
        });
        _color.set(carColors[i % carColors.length]);
        movingCarsMesh.setColorAt(i, _color);
      }
      if (movingCarsMesh.instanceColor) movingCarsMesh.instanceColor.needsUpdate = true;
      scene.add(movingCarsMesh, movingCarsCabinMesh);

      if (isManhattanDusk) {
        const headGeo = new THREE.BoxGeometry(1.7, 0.24, 0.28);
        movingCarHeadlights = new THREE.InstancedMesh(
          headGeo,
          new THREE.MeshBasicMaterial({ color: '#FFF0C4' }),
          carCount
        );
        movingCarTaillights = new THREE.InstancedMesh(
          headGeo,
          new THREE.MeshBasicMaterial({ color: '#FF3628' }),
          carCount
        );
        scene.add(movingCarHeadlights, movingCarTaillights);
      }

      // Pedestrian crosswalk stripes along the avenues
      const stripeGeo = new THREE.BoxGeometry(1.1, 0.08, 3.8);
      const stripeMat = new THREE.MeshBasicMaterial({ color: isManhattanDusk ? '#989DA8' : '#F8FAFC' });
      const stripes: Array<[number, number]> = [];
      for (const cz of [-320, -240, -160, -80, 0, 80, 160, 240, 320]) {
        for (let sx = -62; sx <= -50; sx += 2.4) stripes.push([sx, cz]);
        for (let sx = 50; sx <= 62; sx += 2.4) stripes.push([sx, cz]);
      }
      const stripeMesh = new THREE.InstancedMesh(stripeGeo, stripeMat, stripes.length);
      for (let i = 0; i < stripes.length; i++) {
        _dummy.position.set(stripes[i][0], -39.92, stripes[i][1]);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(1, 1, 1);
        _dummy.updateMatrix();
        stripeMesh.setMatrixAt(i, _dummy.matrix);
      }
      stripeMesh.instanceMatrix.needsUpdate = true;
      stripeMesh.computeBoundingSphere();
      scene.add(stripeMesh);

      if (ep.day === 1) {
        // Real wooden park benches & dark wrought-iron lampposts with warm glowing amber dusk globes!
        const benchWoodMat = new THREE.MeshStandardMaterial({ color: '#4B3220', roughness: 0.90 });
        const benchIronMat = new THREE.MeshStandardMaterial({ color: '#141923', roughness: 0.48, metalness: 0.72 });
        const lampGlowMat = new THREE.MeshBasicMaterial({ color: '#FFC978' });
        const benchSeatGeo = new THREE.BoxGeometry(1.1, 0.16, 3.6);
        const lampPoleGeo = new THREE.CylinderGeometry(0.14, 0.22, 6.2, 8);
        const lampGlobeGeo = new THREE.SphereGeometry(0.46, 10, 8);
        const propsCount = 26;
        const bSeats = new THREE.InstancedMesh(benchSeatGeo, benchWoodMat, propsCount);
        const lPoles = new THREE.InstancedMesh(lampPoleGeo, benchIronMat, propsCount);
        const lGlobes = new THREE.InstancedMesh(lampGlobeGeo, lampGlowMat, propsCount);
        let pIdx = 0;
        for (let z = -340; z <= 340 && pIdx < propsCount; z += 56) {
          if (Math.abs(z) < 34) continue;
          for (const side of [-1, 1]) {
            if (pIdx >= propsCount) break;
            _dummy.position.set(side * 8.2, -39.12, z);
            _dummy.rotation.set(0, 0, 0);
            _dummy.scale.set(1, 1, 1);
            _dummy.updateMatrix();
            bSeats.setMatrixAt(pIdx, _dummy.matrix);

            _dummy.position.set(side * 7.4, -36.7, z + 12);
            _dummy.updateMatrix();
            lPoles.setMatrixAt(pIdx, _dummy.matrix);

            _dummy.position.set(side * 7.4, -33.4, z + 12);
            _dummy.updateMatrix();
            lGlobes.setMatrixAt(pIdx, _dummy.matrix);
            pIdx++;
          }
        }
        bSeats.count = pIdx;
        lPoles.count = pIdx;
        lGlobes.count = pIdx;
        bSeats.instanceMatrix.needsUpdate = true;
        lPoles.instanceMatrix.needsUpdate = true;
        lGlobes.instanceMatrix.needsUpdate = true;
        bSeats.computeBoundingSphere();
        lPoles.computeBoundingSphere();
        lGlobes.computeBoundingSphere();
        scene.add(bSeats, lPoles, lGlobes);
      }
    }

    // 3 photorealistic architectural materials (real Manhattan photography for Day 1!)
    const facadeCool = isManhattanDusk && photoAssets?.glassFacade ? null : makeSkyscraperFacadeMaps('glass_blue');
    const facadeWarm = isManhattanDusk && photoAssets?.brickFacade ? null : makeSkyscraperFacadeMaps('limestone_warm');
    const facadeDark = isManhattanDusk && photoAssets?.stoneFacade ? null : makeSkyscraperFacadeMaps('steel_silver');
    for (const f of [facadeCool, facadeWarm, facadeDark]) {
      if (!f) continue;
      registerTex(f.map);
      registerTex(f.emissiveMap);
      registerTex(f.roughnessMap);
      registerTex(f.normalMap);
    }

    const photoRoofTex = isManhattanDusk ? makePhotoTex(photoAssets?.rooftop, 1, 1) : null;
    const roofMat = photoRoofTex
      ? new THREE.MeshStandardMaterial({
          map: photoRoofTex,
          color: '#C2BFC4',
          roughness: 0.90,
          metalness: 0.10,
        })
      : new THREE.MeshStandardMaterial({
          color: '#5C6675',
          roughness: 0.78,
          metalness: 0.2,
        });
    const addFresnelSkyReflection = (mat: THREE.MeshStandardMaterial, tintHex: string, strength = 0.42) => {
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uSkyTint = { value: new THREE.Color(tintHex) };
        shader.fragmentShader =
          'uniform vec3 uSkyTint;\n' +
          shader.fragmentShader.replace(
            '#include <dithering_fragment>',
            `#include <dithering_fragment>
             vec3 fViewDir = normalize(vViewPosition);
             float fresSky = pow(1.0 - max(dot(fViewDir, normal), 0.0), 2.8);
             float paneMask = 1.0 - smoothstep(0.15, 0.55, roughnessFactor);
             gl_FragColor.rgb = mix(gl_FragColor.rgb, uSkyTint, fresSky * paneMask * ${strength.toFixed(2)});`
          );
      };
    };

    const pGlassTex = isManhattanDusk ? makePhotoTex(photoAssets?.glassFacade, 1, 2) : null;
    const pBrickTex = isManhattanDusk ? makePhotoTex(photoAssets?.brickFacade, 1, 2) : null;
    const pStoneTex = isManhattanDusk ? makePhotoTex(photoAssets?.stoneFacade, 1, 2) : null;

    const matGlassBlue = pGlassTex
      ? new THREE.MeshStandardMaterial({
          map: pGlassTex,
          color: '#CFD8E8',
          roughness: 0.16,
          metalness: 0.68,
          envMapIntensity: 1.55,
        })
      : new THREE.MeshStandardMaterial({
          map: facadeCool!.map,
          normalMap: facadeCool!.normalMap,
          normalScale: new THREE.Vector2(0.85, 0.85),
          emissiveMap: facadeCool!.emissiveMap,
          roughnessMap: facadeCool!.roughnessMap,
          color: '#7AA8D1',
          emissive: new THREE.Color('#FFDB9E'),
          emissiveIntensity: 0.14,
          roughness: 0.22,
          metalness: 0.58,
          envMapIntensity: 1.45,
        });
    addFresnelSkyReflection(matGlassBlue, isManhattanDusk ? '#EBB4A8' : '#A9D6FA', isManhattanDusk ? 0.34 : 0.42);

    const matBrick = pBrickTex
      ? new THREE.MeshStandardMaterial({
          map: pBrickTex,
          color: '#C7B6AD',
          roughness: 0.86,
          metalness: 0.04,
        })
      : new THREE.MeshStandardMaterial({
          map: facadeWarm!.map,
          normalMap: facadeWarm!.normalMap,
          normalScale: new THREE.Vector2(0.95, 0.95),
          emissiveMap: facadeWarm!.emissiveMap,
          roughnessMap: facadeWarm!.roughnessMap,
          color: '#EFE3CE',
          emissive: new THREE.Color('#FFE0A3'),
          emissiveIntensity: 0.10,
          roughness: 0.58,
          metalness: 0.14,
        });

    const matLimestone = pStoneTex
      ? new THREE.MeshStandardMaterial({
          map: pStoneTex,
          color: '#CFC8C2',
          roughness: 0.74,
          metalness: 0.08,
        })
      : new THREE.MeshStandardMaterial({
          map: facadeDark!.map,
          normalMap: facadeDark!.normalMap,
          normalScale: new THREE.Vector2(0.85, 0.85),
          emissiveMap: facadeDark!.emissiveMap,
          roughnessMap: facadeDark!.roughnessMap,
          color: '#95AABF',
          emissive: new THREE.Color('#FFE1AE'),
          emissiveIntensity: 0.12,
          roughness: 0.24,
          metalness: 0.65,
          envMapIntensity: 1.4,
        });
    if (!pStoneTex) {
      addFresnelSkyReflection(matLimestone, '#FCE1BA');
    }

    const facadeMats = isManhattanDusk
      ? [matBrick, matLimestone, matGlassBlue, matBrick] // Historic brick-heavy Lower Manhattan mix!
      : [matGlassBlue, matBrick, matLimestone];

    const bGeo = new THREE.BoxGeometry(1, 1, 1);
    const beaconGeo = new THREE.SphereGeometry(1.1, 8, 8);
    const beaconMat = new THREE.MeshBasicMaterial({ color: '#FF3030' });
    const hvacGeo = new THREE.BoxGeometry(1, 1, 1);
    const hvacMat = new THREE.MeshStandardMaterial({ color: '#393E4B', roughness: 0.84, metalness: 0.25 });
    const spireGeo = new THREE.CylinderGeometry(0.14, 0.42, 1, 6);
    const spireMat = new THREE.MeshStandardMaterial({ color: '#B8C2CE', roughness: 0.26, metalness: 0.9 });
    const waterTankGeo = new THREE.CylinderGeometry(2.4, 2.4, 4.6, 10);
    const waterTankMat = new THREE.MeshStandardMaterial({ color: '#6E4B32', roughness: 0.90 });

    const groupBuckets: Array<Array<{ bx: number; bz: number; bw: number; bh: number; bd: number }>> =
      facadeMats.map(() => []);
    const allTowers: Array<{ bx: number; bz: number; bw: number; bh: number; bd: number; hh: number }> = [];
    const setbackRows: Array<{ bx: number; bz: number; bw: number; by: number; bh: number; bd: number }> = [];
    const spireRows: Array<{ bx: number; bz: number; by: number; sh: number }> = [];
    const waterTankRows: Array<{ bx: number; by: number; bz: number }> = [];

    // Ultra-dense Lower Manhattan fabric (~780 towers packing right out to the Hudson River!)
    const gridLimit = isManhattanDusk ? 13 : 9;
    const gridStep = isManhattanDusk ? 54 : 66;
    const maxTowers = isManhattanDusk ? 820 : 300;
    let idx = 0;
    for (let gx = -gridLimit; gx <= gridLimit; gx++) {
      for (let gz = -gridLimit; gz <= gridLimit; gz++) {
        if (idx >= maxTowers) break;
        const wx = gx * gridStep;
        const wz = gz * gridStep;
        if (isManhattanDusk && Math.hypot(wx, wz) > 765) continue;
        // Clear central park + swing gantry corridor + long river vista!
        if (Math.abs(wx) < 76 && (Math.abs(wz) < 420 || wz < 0)) continue;
        if (Math.abs(gx) <= 1 && Math.abs(wz) < 180) continue;
        // Leave clear silhouette space around hero One World Trade Center
        if (isManhattanDusk && Math.hypot(wx - 22, wz + 620) < 74) continue;

        const bw = isManhattanDusk
          ? 28 + seeded(idx * 17 + ep.day) * 24
          : 22 + seeded(idx * 17 + ep.day) * 26;
        const bd = isManhattanDusk
          ? 28 + seeded(idx * 23 + ep.day) * 24
          : 22 + seeded(idx * 23 + ep.day) * 26;
        const distCenter = Math.hypot(wx, wz) / 760;
        const isMidrise = isManhattanDusk && seeded(idx * 37 + 5) < 0.66;
        const bh = isManhattanDusk
          ? isMidrise
            ? 32 + seeded(idx * 41 + ep.day) * 76
            : (118 + seeded(idx * 41 + ep.day) * 195) * clamp(1.22 - distCenter * 0.45, 0.55, 1.25)
          : (75 + seeded(idx * 41 + ep.day) * 245) * clamp(1.26 - distCenter * 0.36, 0.4, 1.38);
        const bx = wx + (seeded(idx * 7) - 0.5) * (isManhattanDusk ? 7 : 10);
        const bz = wz + (seeded(idx * 13) - 0.5) * (isManhattanDusk ? 7 : 10);
        const hh = 4 + seeded(idx * 29) * 9;

        groupBuckets[idx % facadeMats.length].push({ bx, bz, bw, bh, bd });
        allTowers.push({ bx, bz, bw, bh, bd, hh });

        if (bh < 140 && idx % 3 === 1 && waterTankRows.length < 75) {
          waterTankRows.push({ bx: bx + bw * 0.24, by: -40 + bh + 2.3, bz: bz - bd * 0.22 });
        }

        if (bh > 155) {
          const sw = bw * 0.68;
          const sd = bd * 0.68;
          const sh = 20 + seeded(idx * 53) * 32;
          setbackRows.push({ bx, bz, bw: sw, by: -40 + bh + sh * 0.5, bh: sh, bd: sd });
          if (bh > 205 && spireRows.length < 28) {
            const antH = 26 + seeded(idx * 61) * 44;
            spireRows.push({ bx, bz, by: -40 + bh + sh + antH * 0.5, sh: antH });
          }
        }

        if (bh > 155 && beaconMeshes.length < 34) {
          const topH = bh > 155 ? bh + 28 : bh + hh;
          const beacon = new THREE.Mesh(beaconGeo, beaconMat);
          beacon.position.set(bx, -40 + topH + 2.0, bz);
          scene.add(beacon);
          beaconMeshes.push(beacon);
        }
        idx++;
      }
    }

    for (let g = 0; g < facadeMats.length; g++) {
      const list = groupBuckets[g];
      if (!list.length) continue;
      const mat = facadeMats[g];
      const mesh = new THREE.InstancedMesh(
        bGeo,
        [mat, mat, roofMat, roofMat, mat, mat],
        list.length
      );
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        _dummy.position.set(t.bx, -40 + t.bh * 0.5, t.bz);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(t.bw, t.bh, t.bd);
        _dummy.updateMatrix();
        mesh.setMatrixAt(i, _dummy.matrix);
        if (isManhattanDusk) {
          // Subtle warm-terracotta / sandstone / cool-slate variation matching reference photo
          const isWarm = seeded(i * 11 + g * 7) > 0.42;
          _color.setHSL(isWarm ? 0.06 + seeded(i * 5) * 0.04 : 0.60 + seeded(i * 5) * 0.05, 0.14, 0.72 + seeded(i * 9) * 0.28);
        } else {
          _color.setHSL(0.56 + seeded(i * 5 + g * 13) * 0.1, 0.08, 0.88 + seeded(i * 9) * 0.12);
        }
        mesh.setColorAt(i, _color);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      scene.add(mesh);
    }

    // Iconic Hero One World Trade Center (Freedom Tower) rising above Lower Manhattan corridor!
    if (isManhattanDusk) {
      const owtc = new THREE.Group();
      const podiumMat = new THREE.MeshStandardMaterial({
        map: pStoneTex ?? pGlassTex ?? undefined,
        color: '#5A6B80',
        roughness: 0.30,
        metalness: 0.62,
        envMapIntensity: 1.35,
      });
      const owtcTrimMat = new THREE.MeshStandardMaterial({
        color: '#323C4B',
        roughness: 0.45,
        metalness: 0.72,
      });
      const owtcLobbyMat = new THREE.MeshStandardMaterial({
        color: '#2B3544',
        emissive: '#FFB97A',
        emissiveIntensity: 0.55,
        roughness: 0.25,
        metalness: 0.4,
      });
      const owtcGlass = new THREE.MeshStandardMaterial({
        map: pGlassTex ?? undefined,
        color: '#84A7C4',
        roughness: 0.10,
        metalness: 0.84,
        envMapIntensity: 1.9,
      });
      addFresnelSkyReflection(owtcGlass, '#F5C4BE', 0.48);
      const plazaPad = new THREE.Mesh(
        new THREE.BoxGeometry(156, 0.7, 360),
        new THREE.MeshStandardMaterial({
          color: '#3B404C',
          roughness: 0.94,
          metalness: 0.04,
          envMapIntensity: 0.25,
        })
      );
      plazaPad.position.set(0, 0.35, -30);
      const podium = new THREE.Mesh(new THREE.BoxGeometry(52, 50, 52), podiumMat);
      podium.position.y = 25;
      const lobbyBand = new THREE.Mesh(new THREE.BoxGeometry(52.4, 8, 52.4), owtcLobbyMat);
      lobbyBand.position.y = 4.2;
      const podiumCap = new THREE.Mesh(new THREE.BoxGeometry(53.2, 2.2, 53.2), owtcTrimMat);
      podiumCap.position.y = 50.2;
      // Exact tapered chamfered antiprism silhouette rising beside Hudson corridor
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(18.5, 28, 275, 8), owtcGlass);
      shaft.rotation.y = Math.PI / 8;
      shaft.position.y = 50 + 137.5;
      const parapet = new THREE.Mesh(new THREE.CylinderGeometry(19.2, 19.2, 14, 16), podiumMat);
      parapet.position.y = 332;
      const ringDeck = new THREE.Mesh(new THREE.CylinderGeometry(12.2, 14.6, 12, 16), spireMat);
      ringDeck.position.y = 345;
      const needle = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 2.2, 92, 12), spireMat);
      needle.position.y = 397;
      const owtcBeacon = new THREE.Mesh(new THREE.SphereGeometry(2.2, 10, 8), beaconMat);
      owtcBeacon.position.y = 444;
      owtc.add(plazaPad, podium, lobbyBand, podiumCap, shaft, parapet, ringDeck, needle, owtcBeacon);
      owtc.position.set(22, -40, -620);
      scene.add(owtc);
      beaconMeshes.push(owtcBeacon);

      // Flanking Battery Park / Lower Manhattan dusk waterfront blocks to close empty gap past park corridor
      const flankGeo = new THREE.BoxGeometry(1, 1, 1);
      const flankSpecs: Array<[number, number, number, number, number]> = [
        [-96, -540, 48, 92, 54],
        [-106, -650, 52, 76, 58],
        [-92, -745, 56, 48, 46],
        [108, -560, 46, 84, 52],
        [112, -670, 54, 62, 60],
        [98, -755, 50, 42, 48],
      ];
      for (const [fx, fz, fw, fh, fd] of flankSpecs) {
        const fm = new THREE.Mesh(flankGeo, [matBrick, matBrick, roofMat, roofMat, matLimestone, matLimestone]);
        fm.scale.set(fw, fh, fd);
        fm.position.set(fx, -40 + fh * 0.5, fz);
        scene.add(fm);
      }
    }

    const hvacMesh = new THREE.InstancedMesh(hvacGeo, hvacMat, allTowers.length);
    for (let i = 0; i < allTowers.length; i++) {
      const t = allTowers[i];
      _dummy.position.set(t.bx, -40 + t.bh + t.hh * 0.5, t.bz);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(t.bw * 0.44, t.hh, t.bd * 0.42);
      _dummy.updateMatrix();
      hvacMesh.setMatrixAt(i, _dummy.matrix);
    }
    hvacMesh.instanceMatrix.needsUpdate = true;
    hvacMesh.computeBoundingSphere();
    scene.add(hvacMesh);

    if (waterTankRows.length > 0) {
      const wtMesh = new THREE.InstancedMesh(waterTankGeo, waterTankMat, waterTankRows.length);
      for (let i = 0; i < waterTankRows.length; i++) {
        const w = waterTankRows[i];
        _dummy.position.set(w.bx, w.by, w.bz);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(1, 1, 1);
        _dummy.updateMatrix();
        wtMesh.setMatrixAt(i, _dummy.matrix);
      }
      wtMesh.instanceMatrix.needsUpdate = true;
      wtMesh.computeBoundingSphere();
      scene.add(wtMesh);
    }

    if (setbackRows.length > 0) {
      const setMat = isManhattanDusk ? matLimestone : facadeMats[0];
      const setMesh = new THREE.InstancedMesh(
        bGeo,
        [setMat, setMat, roofMat, roofMat, setMat, setMat],
        setbackRows.length
      );
      for (let i = 0; i < setbackRows.length; i++) {
        const s = setbackRows[i];
        _dummy.position.set(s.bx, s.by, s.bz);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(s.bw, s.bh, s.bd);
        _dummy.updateMatrix();
        setMesh.setMatrixAt(i, _dummy.matrix);
      }
      setMesh.instanceMatrix.needsUpdate = true;
      setMesh.computeBoundingSphere();
      scene.add(setMesh);
    }

    if (spireRows.length > 0) {
      const spMesh = new THREE.InstancedMesh(spireGeo, spireMat, spireRows.length);
      for (let i = 0; i < spireRows.length; i++) {
        const sp = spireRows[i];
        _dummy.position.set(sp.bx, sp.by, sp.bz);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(1, sp.sh, 1);
        _dummy.updateMatrix();
        spMesh.setMatrixAt(i, _dummy.matrix);
      }
      spMesh.instanceMatrix.needsUpdate = true;
      spMesh.computeBoundingSphere();
      scene.add(spMesh);
    }

    if (ep.day === 1) {
      // Subtle translucent blush-pink dusk haze wisps high above towers (zero white cartoon discs!)
      const cc = document.createElement('canvas');
      cc.width = 128;
      cc.height = 128;
      const cctx = cc.getContext('2d')!;
      const cg = cctx.createRadialGradient(64, 64, 6, 64, 64, 62);
      cg.addColorStop(0, 'rgba(245,212,208,0.45)');
      cg.addColorStop(0.52, 'rgba(222,198,214,0.22)');
      cg.addColorStop(1, 'rgba(222,198,214,0.0)');
      cctx.fillStyle = cg;
      cctx.fillRect(0, 0, 128, 128);
      const cloudTex = registerTex(new THREE.CanvasTexture(cc));
      cloudTex.colorSpace = THREE.SRGBColorSpace;
      const cPlane = new THREE.PlaneGeometry(1, 1);
      cPlane.rotateX(-Math.PI / 2);
      const cMatWisp = new THREE.MeshBasicMaterial({
        map: cloudTex,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      for (let w = 0; w < 8; w++) {
        const wisp = new THREE.Mesh(cPlane, cMatWisp);
        const side = w % 2 === 0 ? -1 : 1;
        wisp.scale.set(120, 1, 84);
        wisp.position.set(side * (62 + seeded(w * 19) * 58), 165 + w * 14, -220 + w * 58);
        scene.add(wisp);
      }
    }
  } else if (env === 'magma') {
    const uTime = { value: 0 };
    animatedWaterUniforms = { uTime };
    const lavaGeo = new THREE.PlaneGeometry(3400, 3400, 52, 52);
    lavaGeo.rotateX(-Math.PI / 2);
    const lavaMat = new THREE.ShaderMaterial({
      uniforms: { uTime },
      vertexShader: `
        uniform float uTime; varying vec2 vUv;
        void main() {
          vUv = uv * 22.0;
          vec3 p = position;
          p.y += sin(p.x * 0.03 + uTime) * 1.4;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime; varying vec2 vUv;
        void main() {
          float n = sin(vUv.x * 1.6 + uTime * 0.5) * cos(vUv.y * 1.8 - uTime * 0.4);
          float crack = smoothstep(0.06, 0.48, abs(n));
          vec3 rock = vec3(0.09, 0.04, 0.035);
          vec3 glow = mix(vec3(1.0, 0.34, 0.02), vec3(1.0, 0.86, 0.22), 1.0 - crack);
          gl_FragColor = vec4(mix(glow, rock, crack), 1.0);
        }
      `,
    });
    const lava = new THREE.Mesh(lavaGeo, lavaMat);
    lava.position.y = -45;
    scene.add(lava);
  } else if (env === 'alpine' || env === 'ice' || env === 'canyon') {
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(3800, 3800),
      new THREE.MeshStandardMaterial({
        color: env === 'ice' ? '#D6EEFF' : env === 'canyon' ? '#6D2812' : '#E2E8F0',
        roughness: env === 'ice' ? 0.25 : 0.92,
      })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -48;
    scene.add(ground);

    const mMat = new THREE.MeshStandardMaterial({
      color: env === 'ice' ? '#0C6F9E' : env === 'canyon' ? '#9A3818' : '#7C98B3',
      emissive: env === 'ice' ? '#0A4B6E' : env === 'canyon' ? '#3B1508' : '#2D4D70',
      emissiveIntensity: env === 'canyon' ? 0.1 : 0.16,
      roughness: env === 'ice' ? 0.32 : 0.88,
      flatShading: false,
    });
    const capMat = new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.78 });
    for (let i = 0; i < 48; i++) {
      const ang = (i / 48) * Math.PI * 2;
      const dist = 420 + seeded(i * 19 + ep.day) * 620;
      const hM = 120 + seeded(i * 31 + ep.day) * 220;
      const rM = 125 + seeded(i * 13) * 140;
      const px = Math.cos(ang) * dist;
      const pz = Math.sin(ang) * dist - 320;
      // Extra-wide alpine corridor clearance so sunlit peaks frame the sky without clipping!
      if (Math.abs(px) < 340 && pz < 260 && pz > -2400) continue;
      const geo = new THREE.SphereGeometry(1, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.52);
      const pos = geo.attributes.position;
      for (let v = 0; v < pos.count; v++) {
        const vx = pos.getX(v);
        const vy = pos.getY(v);
        const vz = pos.getZ(v);
        const ridge = 0.8 + 0.2 * Math.sin(vx * 3.1 + i) * Math.cos(vz * 2.8 - i * 1.4);
        pos.setXYZ(v, vx * rM * ridge, Math.max(0, vy) * hM * (0.75 + 0.3 * ridge), vz * rM * ridge);
      }
      geo.computeVertexNormals();
      const peak = new THREE.Mesh(geo, mMat);
      peak.position.set(px, -49, pz);
      scene.add(peak);
      if (env !== 'canyon') {
        const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.38), capMat);
        cap.scale.set(rM * 0.64, hM * 0.48, rM * 0.64);
        cap.position.set(px, -48 + hM * 0.55, pz);
        scene.add(cap);
      }
    }
  } else if (env === 'park') {
    // Rich sunlit park lawn with mowing stripes, gravel paths, court, cottages, rounded trees & skyline!
    const grassTex = registerTex(makeParkGrassTexture());
    grassTex.repeat.set(32, 32);
    const meadow = new THREE.Mesh(
      new THREE.PlaneGeometry(3600, 3600),
      new THREE.MeshStandardMaterial({ map: grassTex, color: '#54A95B', roughness: 0.94 })
    );
    meadow.rotation.x = -Math.PI / 2;
    meadow.position.y = -40;
    scene.add(meadow);

    // Concrete/gravel plaza ring & radiating park pathways around the trampoline
    const pathMat = new THREE.MeshStandardMaterial({ color: '#DDD5C2', roughness: 0.92 });
    const plaza = new THREE.Mesh(new THREE.RingGeometry(24, 38, 48), pathMat);
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.y = -39.88;
    scene.add(plaza);
    for (let p = 0; p < 4; p++) {
      const walk = new THREE.Mesh(new THREE.PlaneGeometry(9.5, 420), pathMat);
      walk.rotation.x = -Math.PI / 2;
      walk.rotation.z = (p / 4) * Math.PI * 2;
      walk.position.set(Math.sin((p / 4) * Math.PI * 2) * 235, -39.86, Math.cos((p / 4) * Math.PI * 2) * 235);
      scene.add(walk);
    }

    // Blue/orange basketball court beside the trampoline for instant scale reference!
    const court = new THREE.Mesh(
      new THREE.PlaneGeometry(28, 52),
      new THREE.MeshStandardMaterial({ color: '#2563EB', roughness: 0.8 })
    );
    court.rotation.x = -Math.PI / 2;
    court.position.set(62, -39.84, -36);
    scene.add(court);
    const keyPaint = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 48),
      new THREE.MeshStandardMaterial({ color: '#EA580C', roughness: 0.82 })
    );
    keyPaint.rotation.x = -Math.PI / 2;
    keyPaint.position.set(62, -39.82, -36);
    scene.add(keyPaint);

    // Rounded leafy park trees (trunks + lush multi-green canopy spheres — ZERO dark cones!)
    const trunkGeo = new THREE.CylinderGeometry(0.9, 1.35, 11, 7);
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#6B4423', roughness: 0.92 });
    const canopyGeo = new THREE.IcosahedronGeometry(7.2, 1);
    const canopyMat = new THREE.MeshStandardMaterial({ color: '#2E8B47', roughness: 0.86 });
    const treeCount = 170;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
    const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, treeCount);
    const leafColors = [new THREE.Color('#2E8B47'), new THREE.Color('#3DA352'), new THREE.Color('#226F38'), new THREE.Color('#4FB35B')];
    let placedTrees = 0;
    for (let i = 0; i < treeCount; i++) {
      const ang = seeded(i * 13 + 3) * Math.PI * 2;
      const r = 64 + seeded(i * 7 + 1) * 310;
      const tx = Math.cos(ang) * r;
      const tz = Math.sin(ang) * r;
      // Keep court & center plaza clear (skip via counter, never leave identity matrix at origin!)
      if (tx > 40 && tx < 84 && tz > -70 && tz < -2) continue;
      if (Math.abs(tx) < 12 && Math.abs(tz) < 260) continue;
      const sc = 0.78 + seeded(i * 17) * 1.15;
      _dummy.position.set(tx, -40 + 5.5 * sc, tz);
      _dummy.scale.setScalar(sc);
      _dummy.rotation.set(0, seeded(i * 29) * Math.PI, 0);
      _dummy.updateMatrix();
      trunks.setMatrixAt(placedTrees, _dummy.matrix);
      _dummy.position.set(tx, -40 + 13.5 * sc, tz);
      _dummy.scale.set(sc * 1.15, sc * 0.95, sc * 1.15);
      _dummy.updateMatrix();
      canopies.setMatrixAt(placedTrees, _dummy.matrix);
      canopies.setColorAt(placedTrees, leafColors[placedTrees % leafColors.length]);
      placedTrees++;
    }
    trunks.count = placedTrees;
    canopies.count = placedTrees;
    trunks.instanceMatrix.needsUpdate = true;
    canopies.instanceMatrix.needsUpdate = true;
    if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
    scene.add(trunks, canopies);

    // Suburban houses with pitched terracotta roofs around the outer park perimeter
    const wallMat = new THREE.MeshStandardMaterial({ color: '#F3EFE6', roughness: 0.88 });
    const roofMat = new THREE.MeshStandardMaterial({ color: '#B94E35', roughness: 0.82 });
    const houseGeo = new THREE.BoxGeometry(22, 16, 18);
    const roofGeo = new THREE.ConeGeometry(18, 11, 4);
    roofGeo.rotateY(Math.PI * 0.25);
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2 + 0.1;
      const dist = 240 + (i % 3) * 70;
      const hx = Math.cos(ang) * dist;
      const hz = Math.sin(ang) * dist;
      const h = new THREE.Mesh(houseGeo, wallMat);
      h.position.set(hx, -32, hz);
      h.rotation.y = -ang;
      const rf = new THREE.Mesh(roofGeo, roofMat);
      rf.position.set(hx, -18.5, hz);
      rf.rotation.y = -ang;
      scene.add(h, rf);
    }

    // Distant city skyline ring with crisp window texture for breathtaking 1,000m–2,000m perspective!
    const wc = document.createElement('canvas');
    wc.width = 128; wc.height = 256;
    const wctx = wc.getContext('2d')!;
    wctx.fillStyle = '#526A85';
    wctx.fillRect(0, 0, 128, 256);
    for (let ry = 8; ry < 248; ry += 14) {
      for (let rx = 8; rx < 120; rx += 16) {
        wctx.fillStyle = seeded(rx * 13 + ry * 7) > 0.35 ? '#BFDDF8' : '#7B98B8';
        wctx.fillRect(rx, ry, 10, 8);
      }
    }
    const wTex = registerTex(new THREE.CanvasTexture(wc));
    wTex.colorSpace = THREE.SRGBColorSpace;
    const skyMat = new THREE.MeshStandardMaterial({ map: wTex, roughness: 0.55, metalness: 0.15 });
    const bGeo = new THREE.BoxGeometry(1, 1, 1);
    const cityRing = new THREE.InstancedMesh(bGeo, skyMat, 48);
    for (let i = 0; i < 48; i++) {
      const ang = (i / 48) * Math.PI * 2;
      const dist = 620 + seeded(i * 41) * 160;
      const bw = 38 + seeded(i * 19) * 32;
      const bh = 80 + seeded(i * 23) * 240;
      _dummy.position.set(Math.cos(ang) * dist, -40 + bh * 0.5, Math.sin(ang) * dist);
      _dummy.scale.set(bw, bh, bw);
      _dummy.rotation.set(0, -ang, 0);
      _dummy.updateMatrix();
      cityRing.setMatrixAt(i, _dummy.matrix);
    }
    cityRing.instanceMatrix.needsUpdate = true;
    scene.add(cityRing);

    // Soft feathered radial-gradient cloud ring layers (zero faceted polygons from above!)
    const cc = document.createElement('canvas');
    cc.width = 128; cc.height = 128;
    const cctx = cc.getContext('2d')!;
    const cg = cctx.createRadialGradient(64, 64, 6, 64, 64, 62);
    cg.addColorStop(0, 'rgba(255,255,255,0.92)');
    cg.addColorStop(0.5, 'rgba(244,249,255,0.58)');
    cg.addColorStop(1, 'rgba(240,248,255,0.0)');
    cctx.fillStyle = cg;
    cctx.fillRect(0, 0, 128, 128);
    const cloudTex = registerTex(new THREE.CanvasTexture(cc));
    cloudTex.colorSpace = THREE.SRGBColorSpace;
    const cloudGeo = new THREE.PlaneGeometry(1, 1);
    cloudGeo.rotateX(-Math.PI / 2);
    const puffMat = new THREE.MeshBasicMaterial({ map: cloudTex, transparent: true, opacity: 0.78, depthWrite: false, side: THREE.DoubleSide });
    for (const [cy, cr, cnt] of [[115, 86, 20], [285, 130, 22]]) {
      for (let i = 0; i < cnt; i++) {
        const a = (i / cnt) * Math.PI * 2 + cy * 0.01;
        const rr = cr + seeded(i * 11 + cy) * 95;
        const puff = new THREE.Mesh(cloudGeo, puffMat);
        const s = 92 + seeded(i * 7) * 76;
        puff.scale.set(s, 1, s * (0.72 + seeded(i * 13) * 0.42));
        puff.position.set(Math.cos(a) * rr, cy + seeded(i * 17) * 14, Math.sin(a) * rr);
        scene.add(puff);
      }
    }
  } else if (env === 'space') {
    // Rich marbled Earth sphere with sunlit blue oceans, cloud wisps & glowing limb halo
    const ec = document.createElement('canvas');
    ec.width = 512;
    ec.height = 256;
    const ectx = ec.getContext('2d')!;
    const g = ectx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#0E3A8A');
    g.addColorStop(0.5, '#1D4ED8');
    g.addColorStop(1, '#0F2A5E');
    ectx.fillStyle = g;
    ectx.fillRect(0, 0, 512, 256);
    // Subtle continental patches + swirling cloud bands
    for (let i = 0; i < 42; i++) {
      ectx.fillStyle = i % 3 === 0 ? 'rgba(34,139,84,0.48)' : 'rgba(226,232,240,0.52)';
      ectx.beginPath();
      ectx.ellipse(
        seeded(i * 13) * 512,
        40 + seeded(i * 29) * 176,
        24 + seeded(i * 7) * 58,
        10 + seeded(i * 19) * 26,
        seeded(i * 3) * Math.PI,
        0,
        Math.PI * 2
      );
      ectx.fill();
    }
    const earthTex = registerTex(new THREE.CanvasTexture(ec));
    earthTex.colorSpace = THREE.SRGBColorSpace;

    const earth = new THREE.Mesh(
      new THREE.SphereGeometry(520, 48, 36),
      new THREE.MeshStandardMaterial({
        map: earthTex,
        emissive: '#0B2452',
        emissiveIntensity: 0.45,
        roughness: 0.58,
      })
    );
    earth.rotation.x = Math.PI * 0.48;
    earth.position.set(0, -560, -240);
    scene.add(earth);
    const atmo = new THREE.Mesh(
      new THREE.SphereGeometry(542, 48, 36),
      new THREE.MeshBasicMaterial({
        color: '#38BDF8',
        transparent: true,
        opacity: 0.32,
        side: THREE.BackSide,
      })
    );
    atmo.position.copy(earth.position);
    scene.add(atmo);
  }

  /* --- SCENE HERO STRUCTURE --- */
  if (ep.sceneType === 'slide' || ep.sceneType === 'ice_slide') {
    const isIce = ep.sceneType === 'ice_slide';
    // LONG 1,980m curving water slide descending progressively from 18° -> 89° into ocean bullseye!
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 72; i++) {
      const t = i / 72;
      const x = Math.sin(t * Math.PI * 4.0) * 28 * (1 - t * 0.65);
      // Flat scenic launch -> sweeping drop -> dramatic near-vertical plunge at t > 0.78!
      const y = 410 - (0.35 * t + 0.65 * Math.pow(t, 2.15)) * 441.2;
      const z = -t * 1980;
      pts.push(new THREE.Vector3(x, y, z));
    }
    trackCurve = new THREE.CatmullRomCurve3(pts);
    // U-channel with 360 tubular segments and WORLD-FIXED UVs (seam every ~5.5m — ZERO conveyor illusion!)
    const uGeo = createUChannelGeometry(trackCurve, 360, 4.2, 20);
    const uPos = uGeo.attributes.uv;
    for (let i = 0; i < uPos.count; i++) {
      // Scale u so 1 tile = 1 real fiberglass segment (about 16.5m -> crisp bolted rings every 5.5m!)
      uPos.setX(i, uPos.getX(i) * 3.8);
    }
    uPos.needsUpdate = true;

    const uTime = { value: 0 };
    animatedWaterUniforms = { uTime };
    const slideMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime,
        uBase: { value: new THREE.Color(isIce ? '#38BDF8' : ep.palette.trackPrimary) },
        uAlt: { value: new THREE.Color(isIce ? '#BAE6FD' : '#0284C7') },
        uFoam: { value: new THREE.Color('#F0F9FF') },
      },
      side: THREE.DoubleSide,
      vertexShader: `
        varying vec2 vUv; varying vec3 vNormal; varying vec3 vViewPos;
        void main() {
          vUv = uv;
          vNormal = normalize(normalMatrix * normal);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mv.xyz;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uTime; uniform vec3 uBase; uniform vec3 uAlt; uniform vec3 uFoam;
        varying vec2 vUv; varying vec3 vNormal; varying vec3 vViewPos;
        void main() {
          // STATIONARY world-fixed fiberglass panel bands & bolted joints (proves YOU are moving!)
          float segIdx = floor(vUv.x);
          float altPanel = mod(segIdx, 2.0);
          vec3 panelCol = mix(uBase, uAlt, altPanel * 0.28);
          float f = fract(vUv.x);
          float seam = smoothstep(0.94, 0.99, f) + smoothstep(0.06, 0.01, f);
          // Subtle racing stripe edges anchored to the stationary flume walls
          float edgeDist = abs(vUv.y - 0.5);
          float lipStripe = smoothstep(0.37, 0.44, edgeDist);
          float centerGuide = 1.0 - smoothstep(0.0, 0.06, edgeDist);
          // Subtle translucent sunlit water shimmer (very delicate, NOT fast conveyor bands!)
          float centerWater = 1.0 - smoothstep(0.08, 0.36, edgeDist);
          float caustic = sin(vUv.y * 28.0 + uTime * 1.6) * sin(vUv.x * 1.9 - uTime * 0.55) * 0.5 + 0.5;
          vec3 col = mix(panelCol, uFoam, centerWater * caustic * 0.14 + lipStripe * 0.45 + centerGuide * 0.08);
          // Subtle bright fiberglass bolted joint ring every segment
          col = mix(col, col * 0.78 + vec3(0.06, 0.10, 0.12), seam * 0.72);
          vec3 viewDir = normalize(vViewPos);
          float spec = pow(max(dot(normalize(vNormal), normalize(vec3(0.25, 0.85, 0.4) + viewDir)), 0.0), 42.0);
          gl_FragColor = vec4(col + spec * 0.34, 1.0);
        }
      `,
    });
    scene.add(new THREE.Mesh(uGeo, slideMat));

    // Dense overhead steel hoops & grounded support piers every ~28m (72 arches -> screaming speed parallax!)
    const archMat = new THREE.MeshStandardMaterial({
      color: isIce ? '#E0F2FE' : ep.palette.accent,
      emissive: isIce ? '#38BDF8' : ep.palette.accent,
      emissiveIntensity: isIce ? 0.24 : 0.28,
      roughness: 0.3,
      metalness: 0.1,
    });
    const pillarMat = new THREE.MeshStandardMaterial({
      color: isIce ? '#7DD3FC' : '#CBD5E1',
      roughness: 0.38,
      metalness: isIce ? 0.15 : 0.75,
    });
    const railSideMat = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.3, metalness: 0.4 });
    const archCount = 68;
    for (let i = 1; i < archCount; i++) {
      const t = i / archCount;
      const p = trackCurve.getPointAt(t);
      const tan = trackCurve.getTangentAt(t);
      // Every arch is a steel hoop over the flume
      const arch = new THREE.Mesh(new THREE.TorusGeometry(4.45, 0.22, 8, 22, Math.PI), archMat);
      arch.up.set(0, 1, 0);
      arch.position.set(p.x, p.y - 0.1, p.z);
      arch.lookAt(_v1.copy(p).add(tan));
      scene.add(arch);

      // Grounded twin support piers every 3rd arch
      if (i % 3 === 0) {
        const hPil = Math.max(8, p.y + 34);
        const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.95, hPil, 8), pillarMat);
        pil.position.set(p.x, p.y - hPil * 0.5 - 5.2, p.z);
        scene.add(pil);
        // Crossbeam cap positioned cleanly underneath the flume hull
        const cap = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.65, 1.1), railSideMat);
        cap.position.set(p.x, p.y - 5.2, p.z);
        cap.lookAt(_v1.copy(p).add(tan).setY(p.y - 5.2));
        scene.add(cap);
      }
    }
  } else if (isPendulumScene) {
    // Sleek dark graphite structural steel A-frame gantry flanking the Central Park swing corridor!
    gantryGroup = new THREE.Group();
    const steelMat = new THREE.MeshStandardMaterial({
      color: '#2B3442',
      roughness: 0.34,
      metalness: 0.82,
    });
    const braceMat = new THREE.MeshStandardMaterial({
      color: '#64748B',
      roughness: 0.28,
      metalness: 0.88,
    });
    const pulleyMat = new THREE.MeshStandardMaterial({
      color: '#CBD5E1',
      roughness: 0.22,
      metalness: 0.94,
    });

    const topY = pivotWorld.y;
    const baseY = -40;
    const spanX = 58;
    const legSpreadZ = 48;

    const addStrut = (pA: THREE.Vector3, pB: THREE.Vector3, rad: number, mat: THREE.Material) => {
      const dir = new THREE.Vector3().subVectors(pB, pA);
      const len = dir.length();
      const mid = new THREE.Vector3().addVectors(pA, pB).multiplyScalar(0.5);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, len, 8), mat);
      m.position.copy(mid);
      m.quaternion.setFromUnitVectors(_up, dir.normalize());
      gantryGroup!.add(m);
    };

    for (const side of [-1, 1]) {
      const pTop = new THREE.Vector3(side * spanX, topY, 0);
      const pBotF = new THREE.Vector3(side * (spanX + 22), baseY, legSpreadZ);
      const pBotB = new THREE.Vector3(side * (spanX + 22), baseY, -legSpreadZ);
      for (const pBot of [pBotF, pBotB]) {
        const dir = new THREE.Vector3().subVectors(pBot, pTop);
        const len = dir.length();
        const mid = new THREE.Vector3().addVectors(pTop, pBot).multiplyScalar(0.5);
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 3.2, len, 10), steelMat);
        leg.position.copy(mid);
        leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize());
        gantryGroup.add(leg);
      }
      for (let tier = 0; tier < 4; tier++) {
        const u0 = (tier + 0.2) / 4.2;
        const u1 = (tier + 1.0) / 4.2;
        const f0 = new THREE.Vector3().lerpVectors(pTop, pBotF, u0);
        const b0 = new THREE.Vector3().lerpVectors(pTop, pBotB, u0);
        const f1 = new THREE.Vector3().lerpVectors(pTop, pBotF, u1);
        const b1 = new THREE.Vector3().lerpVectors(pTop, pBotB, u1);
        addStrut(f0, b0, 0.72, braceMat);
        addStrut(f0, b1, 0.45, steelMat);
        addStrut(b0, f1, 0.45, steelMat);
      }
      const topBeacon = new THREE.Mesh(
        new THREE.SphereGeometry(1.25, 8, 8),
        new THREE.MeshBasicMaterial({ color: '#FF3030' })
      );
      topBeacon.position.set(side * spanX, topY + 4.4, 0);
      gantryGroup.add(topBeacon);
      beaconMeshes.push(topBeacon);
    }

    const axle = new THREE.Mesh(
      new THREE.CylinderGeometry(2.4, 2.4, spanX * 2 + 10, 14),
      braceMat
    );
    axle.rotation.z = Math.PI / 2;
    axle.position.copy(pivotWorld);
    gantryGroup.add(axle);
    // Steel pulley sheaves matching the exact WORLD anchor points of the swing ropes!
    for (const px of [-2.4, 2.4]) {
      const sheave = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 1.4, 16), pulleyMat);
      sheave.rotation.z = Math.PI / 2;
      sheave.position.set(px, pivotWorld.y, pivotWorld.z);
      gantryGroup.add(sheave);
    }
    scene.add(gantryGroup);

    if (ep.day === 1) {
      // REAL interlocking galvanized steel oval chain links (alternating 90° rotated welded links!)
      const steelTex = registerTex(makeGalvanizedSteelTexture());
      const chainMat = new THREE.MeshStandardMaterial({
        map: steelTex,
        color: '#E2E8F0',
        emissive: new THREE.Color('#4A5E75'),
        emissiveIntensity: 0.24,
        roughness: 0.24,
        metalness: 0.88,
      });
      // Realistic sleek playground galvanized steel chain proportions (NOT chunky anchor chain!)
      const nearLinkGeo = makeChainLinkGeometry(0.072, 0.038, 0.0074);
      const upperLinkGeo = makeChainLinkGeometry(2.25, 0.36, 0.050);
      const lowerLinkGeo = makeChainLinkGeometry(0.068, 0.036, 0.0072);
      for (let i = 0; i < 2; i++) {
        const nearM = new THREE.InstancedMesh(nearLinkGeo, chainMat, CHAIN_NEAR_LINKS);
        nearM.frustumCulled = false;
        scene.add(nearM);
        chainLinkMeshes.push(nearM);

        const upperM = new THREE.InstancedMesh(upperLinkGeo, chainMat, CHAIN_UPPER_LINKS);
        upperM.frustumCulled = false;
        scene.add(upperM);
        chainUpperMeshes.push(upperM);

        // Tight 9-link steel chain dropping seamlessly from inside the bare fist straight DOWN to the swing seat bracket!
        const lowerM = new THREE.InstancedMesh(lowerLinkGeo, chainMat, 9);
        lowerM.frustumCulled = false;
        scene.add(lowerM);
        lowerChainMeshes.push(lowerM);
      }
    } else {
      // REAL WORLD-SPACE braided steel wire ropes anchored at the gantry sheaves & ending at the hands!
      const cableGeo = new THREE.CylinderGeometry(0.022, 0.014, 1, 8);
      const cableMat = new THREE.MeshStandardMaterial({
        color: '#1E293B',
        roughness: 0.34,
        metalness: 0.88,
      });
      for (let i = 0; i < 2; i++) {
        const c = new THREE.Mesh(cableGeo, cableMat);
        c.frustumCulled = false;
        scene.add(c);
        cableMeshes.push(c);
      }
    }
    // Bungee elastic cord (for bungee scene)
    if (ep.sceneType === 'bungee') {
      const bMat = new THREE.MeshStandardMaterial({ color: '#FACC15', roughness: 0.65, metalness: 0.08 });
      bungeeCordMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1, 10), bMat);
      bungeeCordMesh.frustumCulled = false;
      scene.add(bungeeCordMesh);
      // Launch crane cantilever deck extending from building roof at y=230
      const craneGrp = new THREE.Group();
      const deckMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.55, metalness: 0.72 });
      const hazMat = new THREE.MeshStandardMaterial({ color: '#FACC15', roughness: 0.5 });
      const deck = new THREE.Mesh(new THREE.BoxGeometry(5.5, 1.1, 20), deckMat);
      deck.position.set(0, 230, 8);
      const edge = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.4, 0.9), hazMat);
      edge.position.set(0, 230.65, -2);
      craneGrp.add(deck, edge);
      scene.add(craneGrp);
      bungeeAnchorWorld.set(0, 230.5, -2);
    }
  } else if (ep.sceneType === 'coaster') {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 42; i++) {
      const t = i / 42;
      const x = Math.sin(t * Math.PI * 2.5) * 28;
      const y = 240 - Math.pow(t, 1.45) * 265 + Math.sin(t * Math.PI * 5) * 22;
      const z = -t * 580;
      pts.push(new THREE.Vector3(x, y, z));
    }
    trackCurve = new THREE.CatmullRomCurve3(pts);
    const railMat = new THREE.MeshStandardMaterial({
      color: ep.palette.trackPrimary,
      roughness: 0.32,
      metalness: 0.22,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: '#E2E8F0',
      roughness: 0.38,
      metalness: 0.28,
    });
    // Twin tubular steel coaster rails + solid spine + perpendicular cross-ties
    const leftPts: THREE.Vector3[] = [];
    const rightPts: THREE.Vector3[] = [];
    const railOff = new THREE.Vector3();
    for (let i = 0; i <= 42; i++) {
      const t = i / 42;
      const p = trackCurve.getPointAt(t);
      const tan = trackCurve.getTangentAt(t);
      railOff.crossVectors(tan, _up);
      if (railOff.lengthSq() < 0.001) railOff.set(1, 0, 0);
      railOff.normalize().multiplyScalar(1.35);
      leftPts.push(p.clone().sub(railOff));
      rightPts.push(p.clone().add(railOff));
    }
    scene.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(leftPts), 160, 0.22, 8, false),
        railMat
      )
    );
    scene.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rightPts), 160, 0.22, 8, false),
        railMat
      )
    );
    scene.add(
      new THREE.Mesh(new THREE.TubeGeometry(trackCurve, 160, 0.36, 8, false), steelMat)
    );
    for (let i = 0; i < 95; i++) {
      const t = i / 95;
      const p = trackCurve.getPointAt(t);
      const tan = trackCurve.getTangentAt(t);
      const tie = new THREE.Mesh(new THREE.BoxGeometry(3.05, 0.24, 0.38), steelMat);
      tie.up.set(0, 1, 0);
      tie.position.copy(p);
      tie.lookAt(_v1.copy(p).add(tan));
      scene.add(tie);
    }
    // Grounded steel support columns under coaster rails for authentic scale
    for (let i = 2; i < 40; i += 4) {
      const t = i / 42;
      const p = trackCurve.getPointAt(t);
      const hCol = Math.max(8, p.y + 49);
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.9, hCol, 8), steelMat);
      col.position.set(p.x, p.y - hCol * 0.5 - 0.5, p.z);
      scene.add(col);
    }
  } else if (ep.sceneType === 'tunnel') {
    // Sleek dark glossy enclosing tube shell so glowing rings reflect like a real acrylic ride!
    const shell = new THREE.Mesh(
      new THREE.CylinderGeometry(9.6, 9.6, 620, 28, 1, true),
      new THREE.MeshPhysicalMaterial({
        color: '#0A1020',
        roughness: 0.14,
        metalness: 0.55,
        clearcoat: 0.9,
        side: THREE.BackSide,
      })
    );
    shell.rotation.x = Math.PI / 2;
    shell.position.set(0, 0, -250);
    scene.add(shell);

    const ringGeo = new THREE.TorusGeometry(8.6, 0.36, 12, 36);
    for (let i = 0; i < 42; i++) {
      const col =
        i % 3 === 0
          ? ep.palette.trackPrimary
          : i % 3 === 1
            ? ep.palette.trackSecondary
            : ep.palette.accent;
      const mat = new THREE.MeshStandardMaterial({
        color: col,
        emissive: col,
        emissiveIntensity: 1.35,
        roughness: 0.18,
      });
      const ring = new THREE.Mesh(ringGeo, mat);
      ring.position.set(Math.sin(i * 0.28) * 1.4, Math.cos(i * 0.22) * 0.9, -i * 12);
      scene.add(ring);
      dynamicRingMeshes.push(ring);
    }
  } else if (ep.sceneType === 'escalator' || ep.sceneType === 'bridge') {
    const tex = registerTex(makePlankTexture());
    const stepMat = new THREE.MeshStandardMaterial({
      map: ep.sceneType === 'bridge' ? tex : null,
      color: ep.sceneType === 'bridge' ? '#A46A3C' : '#334155',
      roughness: ep.sceneType === 'bridge' ? 0.86 : 0.28,
      metalness: ep.sceneType === 'bridge' ? 0.0 : 0.86,
    });
    const edgeGlowMat = new THREE.MeshBasicMaterial({ color: ep.palette.accent });
    for (let i = 0; i < 64; i++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(7.0, 0.5, 1.75), stepMat);
      const sy = ep.sceneType === 'escalator' ? i * 1.42 - 10 : Math.sin(i * 0.14) * 1.8 - 4;
      const sz = -i * (ep.sceneType === 'escalator' ? 2.75 : 4.1);
      step.position.set(0, sy, sz);
      scene.add(step);
      dynamicRingMeshes.push(step);
      if (ep.sceneType === 'escalator') {
        const nosing = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.06, 0.12), edgeGlowMat);
        nosing.position.set(0, 0.26, 0.84);
        step.add(nosing);
      }
    }
    const railMat = new THREE.MeshStandardMaterial({
      color: '#1E293B',
      emissive: ep.palette.accent,
      emissiveIntensity: 0.85,
      roughness: 0.22,
      metalness: 0.72,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#7DD3FC',
      transparent: true,
      opacity: 0.22,
      roughness: 0.1,
      side: THREE.DoubleSide,
    });
    const slopeAng = Math.atan2(1.42, 2.75); // Exact escalator rise angle!
    for (const s of [-3.65, 3.65]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 280), railMat);
      if (ep.sceneType === 'escalator') {
        rail.position.set(s, 35, -75);
        rail.rotation.x = slopeAng;
      } else {
        rail.position.set(s, -1, -135);
      }
      scene.add(rail);
      if (ep.sceneType === 'escalator') {
        const glass = new THREE.Mesh(new THREE.BoxGeometry(0.08, 3.8, 280), glassMat);
        glass.rotation.x = slopeAng;
        glass.position.set(s, 33.1, -75);
        scene.add(glass);
      }
    }
  } else if (ep.sceneType === 'trampoline') {
    const grp = new THREE.Group();
    const frameMat = new THREE.MeshStandardMaterial({ color: '#CBD5E1', metalness: 0.28, roughness: 0.36 });
    const padMat = new THREE.MeshStandardMaterial({ color: '#1D4ED8', roughness: 0.42 });
    const trimMat = new THREE.MeshStandardMaterial({ color: '#FACC15', roughness: 0.44 });
    // Outer royal-blue padded safety collar + bright yellow inner target rim
    const ring = new THREE.Mesh(new THREE.TorusGeometry(24.5, 2.2, 14, 48), padMat);
    ring.rotation.x = Math.PI / 2;
    const trim = new THREE.Mesh(new THREE.TorusGeometry(21.4, 0.72, 10, 48), trimMat);
    trim.rotation.x = Math.PI / 2;
    trim.position.y = 0.4;
    // Crisp woven trampoline mat canvas texture with Olympic crosshair & concentric rings!
    const tc = document.createElement('canvas');
    tc.width = 512; tc.height = 512;
    const tctx = tc.getContext('2d')!;
    tctx.fillStyle = '#161E2E';
    tctx.fillRect(0, 0, 512, 512);
    tctx.strokeStyle = 'rgba(148,163,184,0.16)';
    tctx.lineWidth = 2;
    for (let g = 0; g < 512; g += 16) {
      tctx.beginPath(); tctx.moveTo(g, 0); tctx.lineTo(g, 512); tctx.stroke();
      tctx.beginPath(); tctx.moveTo(0, g); tctx.lineTo(512, g); tctx.stroke();
    }
    // Concentric jump rings + bold Olympic crosshair target!
    tctx.strokeStyle = 'rgba(255,255,255,0.65)';
    tctx.lineWidth = 6;
    for (const r of [64, 130, 196]) {
      tctx.beginPath(); tctx.arc(256, 256, r, 0, Math.PI * 2); tctx.stroke();
    }
    tctx.strokeStyle = '#FACC15';
    tctx.lineWidth = 10;
    tctx.beginPath(); tctx.moveTo(190, 256); tctx.lineTo(322, 256); tctx.stroke();
    tctx.beginPath(); tctx.moveTo(256, 190); tctx.lineTo(256, 322); tctx.stroke();
    const trampTex = registerTex(new THREE.CanvasTexture(tc));
    trampTex.colorSpace = THREE.SRGBColorSpace;
    const matGeo = new THREE.CircleGeometry(21.4, 48);
    matGeo.rotateX(-Math.PI / 2);
    const bounceMat = new THREE.MeshStandardMaterial({ map: trampTex, roughness: 0.85, side: THREE.DoubleSide });
    trampMatMesh = new THREE.Mesh(matGeo, bounceMat);
    trampMatMesh.position.y = 0.08;
    // 32 metallic coil springs bridging mat edge to outer frame!
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      const spring = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 3.0, 6), frameMat);
      spring.rotation.z = Math.PI / 2;
      spring.rotation.y = -a;
      spring.position.set(Math.cos(a) * 22.8, 0.15, Math.sin(a) * 22.8);
      grp.add(spring);
    }
    // Steel frame legs down into park ground (-40)
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.6, 6.4, 8), frameMat);
      leg.position.set(Math.cos(a) * 24.5, -3.1, Math.sin(a) * 24.5);
      grp.add(leg);
    }
    grp.add(ring, trim, trampMatMesh);
    grp.position.y = -34.2;
    scene.add(grp);
  } else if (ep.sceneType === 'drop') {
    // REAL 3D steel lattice diving tower from ocean (-32) up to 220m with 3 distinct springboards!
    const towerGrp = new THREE.Group();
    const steelMat = new THREE.MeshStandardMaterial({ color: '#DC2626', metalness: 0.45, roughness: 0.44 });
    const railMat = new THREE.MeshStandardMaterial({ color: '#E2E8F0', metalness: 0.24, roughness: 0.36 });
    const hazMat = new THREE.MeshStandardMaterial({ color: '#FACC15', roughness: 0.48 });

    // Non-slip striped fiberglass diving board texture
    const bc = document.createElement('canvas');
    bc.width = 256;
    bc.height = 512;
    const bctx = bc.getContext('2d')!;
    bctx.fillStyle = '#0EA5E9';
    bctx.fillRect(0, 0, 256, 512);
    for (let y = 0; y < 512; y += 28) {
      bctx.fillStyle = y % 56 === 0 ? 'rgba(255,255,255,0.28)' : 'rgba(2,132,199,0.25)';
      bctx.fillRect(0, y, 256, 14);
    }
    bctx.fillStyle = '#F8FAFC';
    bctx.fillRect(10, 0, 14, 512);
    bctx.fillRect(232, 0, 14, 512);
    bctx.fillStyle = '#FACC15';
    bctx.fillRect(0, 0, 256, 12);
    bctx.fillStyle = '#111827';
    for (let x = 0; x < 256; x += 32) bctx.fillRect(x, 0, 16, 12);
    const boardTex = registerTex(new THREE.CanvasTexture(bc));
    boardTex.colorSpace = THREE.SRGBColorSpace;
    const boardMat = new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.62, metalness: 0.1 });

    // 4 heavy vertical lattice columns + cross braces
    const colTop = 216;
    const colBot = -34;
    const colH = colTop - colBot;
    const hw = 4.6;
    for (const sx of [-hw, hw]) {
      for (const sz of [1.0, 9.5]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.72, colH, 10), steelMat);
        col.position.set(sx, (colTop + colBot) * 0.5, sz);
        towerGrp.add(col);
      }
    }
    // Horizontal cross-girders & X-bracing every 18m
    for (let y = -16; y <= colTop; y += 18) {
      const fBeam = new THREE.Mesh(new THREE.BoxGeometry(hw * 2, 0.48, 0.48), steelMat);
      fBeam.position.set(0, y, 1.0);
      const bBeam = new THREE.Mesh(new THREE.BoxGeometry(hw * 2, 0.48, 0.48), steelMat);
      bBeam.position.set(0, y, 9.5);
      const lBeam = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.48, 8.5), steelMat);
      lBeam.position.set(-hw, y, 5.25);
      const rBeam = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.48, 8.5), steelMat);
      rBeam.position.set(hw, y, 5.25);
      towerGrp.add(fBeam, bBeam, lBeam, rBeam);
    }

    // 3 real jump decks + textured springboards projecting out toward -Z over the ocean bullseye!
    const tierHeights = [14, 98, 210];
    divingBoards = [];
    for (const ty of tierHeights) {
      const deck = new THREE.Mesh(new THREE.BoxGeometry(10.8, 0.75, 10.5), steelMat);
      deck.position.set(0, ty - 0.4, 5.25);
      towerGrp.add(deck);

      // Textured springboard pivoted at back (z = 1) so tip flexes authentically on crouch/launch!
      const boardGeo = new THREE.BoxGeometry(2.6, 0.36, 15.5);
      boardGeo.translate(0, 0, -7.75);
      const board = new THREE.Mesh(boardGeo, boardMat);
      board.position.set(0, ty + 0.05, 1.5);
      towerGrp.add(board);
      divingBoards.push(board);

      // Yellow safety fulcrum roller underneath springboard
      const fulc = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 3.0, 12), hazMat);
      fulc.rotation.z = Math.PI / 2;
      fulc.position.set(0, ty - 0.25, -2.5);
      towerGrp.add(fulc);

      // Side handrails back near the deck
      for (const rs of [-1.45, 1.45]) {
        const topRail = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 8.2, 8), railMat);
        topRail.rotation.x = Math.PI / 2;
        topRail.position.set(rs, ty + 1.1, -2.6);
        towerGrp.add(topRail);
        for (const pz of [1.2, -2.6, -6.4]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 1.15, 8), railMat);
          post.position.set(rs, ty + 0.55, pz);
          towerGrp.add(post);
        }
      }
      // Red aviation beacon atop deck corner
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 8), new THREE.MeshBasicMaterial({ color: '#FF3030' }));
      beacon.position.set(-hw, ty + 1.6, 1.0);
      towerGrp.add(beacon);
      beaconMeshes.push(beacon);
      // Bold painted height sign plaque visible right beside the diving board!
      const hLabel = ty === 14 ? '25M' : ty === 98 ? '200M' : '500M';
      const sc = document.createElement('canvas');
      sc.width = 256; sc.height = 128;
      const sctx = sc.getContext('2d')!;
      sctx.fillStyle = '#0F172A';
      sctx.fillRect(0, 0, 256, 128);
      sctx.strokeStyle = '#FACC15';
      sctx.lineWidth = 10;
      sctx.strokeRect(5, 5, 246, 118);
      sctx.fillStyle = '#FFFFFF';
      sctx.font = 'bold 76px sans-serif';
      sctx.textAlign = 'center';
      sctx.textBaseline = 'middle';
      sctx.fillText(hLabel, 128, 66);
      const sTex = registerTex(new THREE.CanvasTexture(sc));
      sTex.colorSpace = THREE.SRGBColorSpace;
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.6), new THREE.MeshBasicMaterial({ map: sTex, side: THREE.DoubleSide }));
      sign.position.set(2.9, ty + 1.8, -5.2);
      sign.rotation.y = -0.35;
      towerGrp.add(sign);
    }
    scene.add(towerGrp);
  } else if (ep.sceneType === 'zipline') {
    const cable = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 620, 8),
      new THREE.MeshStandardMaterial({ color: '#CBD5E1', metalness: 0.92, roughness: 0.22 })
    );
    cable.rotation.x = Math.PI * 0.46;
    cable.position.set(0, 62, -180);
    scene.add(cable);
  } else if (ep.sceneType === 'elevator') {
    const beamMat = new THREE.MeshStandardMaterial({
      color: '#475569',
      metalness: 0.86,
      roughness: 0.3,
    });
    for (let i = 0; i < 42; i++) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(11, 0.7, 0.7), beamMat);
      frame.position.set(0, i * 10 - 20, -4.5);
      scene.add(frame);
      dynamicRingMeshes.push(frame);
    }
  } else if (ep.sceneType === 'ski') {
    // Curved Olympic ski jump inrun ramp with tracks & glowing side walls!
    const rampPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 32; i++) {
      const t = i / 32;
      const y = 160 - Math.pow(t, 0.85) * 120 + Math.pow(Math.max(0, t - 0.72) / 0.28, 2) * 14;
      const z = -t * 360;
      rampPts.push(new THREE.Vector3(0, y, z));
    }
    const rCurve = new THREE.CatmullRomCurve3(rampPts);
    const snowMat = new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.28 });
    const railMat = new THREE.MeshStandardMaterial({ color: ep.palette.accent, roughness: 0.3, metalness: 0.4 });
    for (let i = 0; i < 36; i++) {
      const t = i / 36;
      const p = rCurve.getPointAt(t);
      const tan = rCurve.getTangentAt(t);
      const seg = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.6, 11.5), snowMat);
      seg.position.copy(p);
      seg.lookAt(_v1.copy(p).add(tan));
      scene.add(seg);
      for (const s of [-4.9, 4.9]) {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.5, 11.5), railMat);
        wall.position.set(s, 0.85, 0);
        seg.add(wall);
      }
    }
    trackCurve = rCurve;
  }

  // Soft wind-mist bokeh particles safely >16m ahead of lens
  const pTex = registerTex(makeSoftParticleTexture());
  const pCount = 160;
  const pPositions = new Float32Array(pCount * 3);
  for (let i = 0; i < pCount; i++) {
    const ang = seeded(i * 11) * Math.PI * 2;
    const rad = 6.0 + seeded(i * 17) * 28;
    pPositions[i * 3] = Math.cos(ang) * rad;
    pPositions[i * 3 + 1] = Math.sin(ang) * rad;
    pPositions[i * 3 + 2] = -18 - seeded(i * 23) * 124;
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
  const pMat = new THREE.PointsMaterial({
    map: pTex,
    color:
      ep.environment === 'magma'
        ? '#FDE047'
        : ep.environment === 'ocean' || ep.environment === 'ice'
          ? '#E0F2FE'
          : '#FFFFFF',
    size: 0.65,
    transparent: true,
    opacity: 0.4,
    depthWrite: false,
  });
  const particles = new THREE.Points(pGeo, pMat);
  camera.add(particles);

  const rig = buildRealisticPovRig(ep, registerTex);
  camera.add(rig.root);

  // Subtle warm sunset bounce on the camera rig so bare hands stay integrated in dusk lighting
  if (ep.day === 1) {
    const handFill = new THREE.PointLight('#FFCBA6', 0.14, 3.0);
    handFill.position.set(0.28, 0.25, -0.15);
    camera.add(handFill);
  }

  const getDay1Panic = (t: number) => {
    if (ep.day !== 1) {
      return { slip: 0, gust: 0, crack: 0, looping: false, loopDt: 0, banner: null as string | null, dangerPulse: 0 };
    }
    const tLoop = ep.durationSec * 0.895; // 57.28s
    const slip = t >= 6.0 && t <= 8.1 ? Math.sin(((t - 6.0) / 2.1) * Math.PI) : 0;
    const gust = t >= 21.5 && t <= 24.3 ? Math.sin(((t - 21.5) / 2.8) * Math.PI) : 0;
    const crack = t >= 39.5 && t <= 43.0 ? Math.sin(((t - 39.5) / 3.5) * Math.PI) : 0;
    const looping = t >= tLoop;
    const loopDt = looping ? t - tLoop : 0;
    let banner: string | null = null;
    if (looping) {
      if (loopDt < 2.0) banner = 'GOING OVER THE TOP!';
      else if (loopDt < 4.2) banner = '180° UPSIDE DOWN!!';
      else banner = '360° FULL LOOP!!';
    } else if (crack > 0.15) banner = 'CHAINS AT MAX TENSION!';
    else if (gust > 0.15) banner = "EXTREME WIND · DON'T LOOK DOWN!";
    else if (slip > 0.15) banner = 'LEFT CHAIN SLIPPED!';
    const dangerPulse = Math.max(
      slip * 0.75,
      gust * 0.55,
      crack * 0.90,
      looping ? (loopDt < 4.6 ? 0.92 : 0.32) : 0
    );
    return { slip, gust, crack, looping, loopDt, banner, dangerPulse };
  };

  const hudCtx = hudCanvas.getContext('2d')!;

  const drawHud = (state: EpisodeRuntimeState) => {
    const rw = hudCanvas.width;
    const rh = hudCanvas.height;
    hudCtx.clearRect(0, 0, rw, rh);

    const w = 720;
    const h = 1280;
    hudCtx.save();
    hudCtx.scale(rw / w, rh / h);

    // Very subtle optical lens edge darkening (keeps center razor crisp & bright!)
    const vig = hudCtx.createRadialGradient(w / 2, h / 2, w * 0.42, w / 2, h / 2, h * 0.72);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(5,9,18,0.28)');
    hudCtx.fillStyle = vig;
    hudCtx.fillRect(0, 0, w, h);

    if (ep.sceneType === 'slide' || ep.sceneType === 'ice_slide') {
      hudCtx.fillStyle = 'rgba(255,255,255,0.22)';
      for (let d = 0; d < 12; d++) {
        const dx = seeded(d * 19 + ep.day) * w;
        const dy = ((seeded(d * 31) * h + state.timeSec * (18 + d * 4)) % h);
        const dr = 3 + seeded(d * 7) * 5;
        if (Math.abs(dx - w / 2) < 160 && dy < 420) continue;
        hudCtx.beginPath();
        hudCtx.arc(dx, dy, dr, 0, Math.PI * 2);
        hudCtx.fill();
      }
    }

    const dopamine = evaluateDopamineCue(ep.hud.unit, state.metricValue, ep.hud.peakValue);
    const panic = getDay1Panic(state.timeSec);

    // Pulsing crimson peripheral danger glow during chain slips, link cracks & chain snap!
    if (panic.dangerPulse > 0.05) {
      const pulse = panic.dangerPulse * (0.65 + 0.35 * Math.abs(Math.sin(state.timeSec * 14)));
      const rv = hudCtx.createRadialGradient(w / 2, h / 2, w * 0.36, w / 2, h / 2, h * 0.68);
      rv.addColorStop(0, 'rgba(220,38,38,0)');
      rv.addColorStop(1, `rgba(220,38,38,${(pulse * 0.44).toFixed(3)})`);
      hudCtx.fillStyle = rv;
      hudCtx.fillRect(0, 0, w, h);
    }

    const loopFlash =
      ep.day === 1 && panic.looping && panic.loopDt < 0.22
        ? (1 - panic.loopDt / 0.22) * 0.38
        : ep.day === 1 && panic.looping && Math.abs(panic.loopDt - 2.82) < 0.18
          ? (1 - Math.abs(panic.loopDt - 2.82) / 0.18) * 0.24
          : 0;
    const flashAlpha = Math.max(state.stageFlash * 0.16, dopamine.punch * 0.1, loopFlash);
    if (flashAlpha > 0.01) {
      hudCtx.fillStyle = `rgba(255,255,255,${flashAlpha})`;
      hudCtx.fillRect(0, 0, w, h);
    }

    if (state.payoffBurst > 0) {
      const b = state.payoffBurst;
      if (ep.audio.payoffType === 'splash' || ep.audio.payoffType === 'ice_burst') {
        const g = hudCtx.createLinearGradient(0, h, 0, h * (1 - b * 0.96));
        g.addColorStop(0, `rgba(14,165,233,${0.62 * b})`);
        g.addColorStop(0.65, `rgba(224,242,254,${0.48 * b})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        hudCtx.fillStyle = g;
        hudCtx.fillRect(0, 0, w, h);
      } else {
        hudCtx.fillStyle = `rgba(255,255,255,${Math.max(0, 0.28 - b * 0.28)})`;
        hudCtx.fillRect(0, 0, w, h);
      }
    }

    // Minimal subtle speedlines during fast drop/nadir (keep 180° inverted NYC summit crystal clear!)
    if (state.phase === 'drop' && (ep.day !== 1 || panic.loopDt < 1.5 || panic.loopDt > 4.2)) {
      hudCtx.save();
      hudCtx.strokeStyle = ep.day === 1 ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.22)';
      for (let i = 0; i < (ep.day === 1 ? 10 : 16); i++) {
        const ang = (i / (ep.day === 1 ? 10 : 16)) * Math.PI * 2;
        const r1 = 250 + seeded(i * 19 + Math.floor(state.timeSec * 12)) * 120;
        const r2 = r1 + 140;
        hudCtx.lineWidth = 1.4;
        hudCtx.beginPath();
        hudCtx.moveTo(w / 2 + Math.cos(ang) * r1, h / 2 + Math.sin(ang) * r1);
        hudCtx.lineTo(w / 2 + Math.cos(ang) * r2, h / 2 + Math.sin(ang) * r2);
        hudCtx.stroke();
      }
      hudCtx.restore();
    }

    // 4-Segment Progress Bar
    const segGap = 8;
    const segW = (w - 56 - segGap * 3) / 4;
    const edges = [0, 0.25, 0.52, 0.78, 1.0];
    for (let s = 0; s < 4; s++) {
      const sx = 28 + s * (segW + segGap);
      hudCtx.fillStyle = 'rgba(15,23,42,0.55)';
      hudCtx.fillRect(sx, 20, segW, 7);
      const fill = clamp((state.progress - edges[s]) / (edges[s + 1] - edges[s]), 0, 1);
      hudCtx.fillStyle =
        s + 1 === 4 ? '#EF4444' : s + 1 === state.stageNumber ? ep.palette.hudAccent : '#FFFFFF';
      hudCtx.fillRect(sx, 20, segW * fill, 7);
    }

    // Stage badge + open-loop timer
    hudCtx.font = '700 16px "JetBrains Mono", "DejaVu Sans Mono", monospace';
    hudCtx.textBaseline = 'middle';
    const stageTextW = Math.ceil(hudCtx.measureText(state.stageLabel).width) + 26;
    hudCtx.textAlign = 'left';
    hudCtx.fillStyle = 'rgba(9,13,22,0.78)';
    hudCtx.fillRect(28, 36, stageTextW, 32);
    hudCtx.fillStyle = '#F8FAFC';
    hudCtx.fillText(state.stageLabel, 41, 52);

    const timeLabel = `${Math.floor(state.timeSec)}s / ${ep.durationSec}s`;
    const timeTextW = Math.ceil(hudCtx.measureText(timeLabel).width) + 26;
    hudCtx.textAlign = 'right';
    hudCtx.fillStyle = 'rgba(9,13,22,0.78)';
    hudCtx.fillRect(w - 28 - timeTextW, 36, timeTextW, 32);
    hudCtx.fillStyle = '#CBD5E1';
    hudCtx.fillText(timeLabel, w - 41, 52);

    const isDangerPhase =
      state.phase === 'countdown' ||
      state.phase === 'drop' ||
      (ep.day === 1 && panic.looping);

    // Metric Counter Card with subtle milestone punch
    const cardScale = 1 + dopamine.punch * 0.05;
    hudCtx.save();
    hudCtx.translate(w / 2, 138);
    hudCtx.scale(cardScale, cardScale);
    const cw = 390;
    const ch = 108;
    hudCtx.fillStyle = 'rgba(9,13,22,0.82)';
    hudCtx.fillRect(-cw / 2, -ch / 2, cw, ch);
    hudCtx.strokeStyle = isDangerPhase
      ? '#EF4444'
      : dopamine.punch > 0.2
        ? '#FDE047'
        : 'rgba(255,255,255,0.34)';
    hudCtx.lineWidth = isDangerPhase || dopamine.punch > 0.2 ? 3.5 : 2;
    hudCtx.strokeRect(-cw / 2, -ch / 2, cw, ch);

    hudCtx.font = '700 17px "JetBrains Mono", "DejaVu Sans Mono", monospace';
    hudCtx.textAlign = 'center';
    hudCtx.fillStyle = '#CBD5E1';
    hudCtx.fillText(ep.hud.label, 0, -30);

    hudCtx.font = '800 54px "JetBrains Mono", "DejaVu Sans Mono", monospace';
    hudCtx.fillStyle = isDangerPhase ? '#FF5A5A' : '#FFFFFF';
    hudCtx.fillText(
      formatMetricWithUnit(state.metricValue, ep.hud.unit, ep.hud.decimals),
      0,
      19
    );
    hudCtx.restore();

    // Open-Loop Dopamine Teaser Strip (hidden during countdown/drop)
    if (dopamine.nextTeaser && !isDangerPhase) {
      hudCtx.font = '700 15px "JetBrains Mono", "DejaVu Sans Mono", monospace';
      const txt =
        dopamine.punch > 0.25 && dopamine.currentBadge
          ? dopamine.currentBadge
          : dopamine.nextTeaser;
      const tw = Math.ceil(hudCtx.measureText(txt).width) + 28;
      hudCtx.fillStyle =
        dopamine.punch > 0.25 ? 'rgba(202,138,4,0.92)' : 'rgba(9,13,22,0.74)';
      hudCtx.fillRect((w - tw) / 2, 204, tw, 28);
      hudCtx.fillStyle = dopamine.punch > 0.25 ? '#090D16' : '#FDE047';
      hudCtx.textAlign = 'center';
      hudCtx.fillText(txt, w / 2, 218);
    }

    // Hook / Escalation Headline + Tactical Panic Banner
    const activeHeadline = panic.banner ?? state.activeOverlay;
    const headlineAlpha = panic.banner ? 1 : state.overlayOpacity;
    if (activeHeadline && headlineAlpha > 0.01) {
      hudCtx.save();
      hudCtx.globalAlpha = headlineAlpha;
      hudCtx.font = '900 36px "Noto Sans", "DejaVu Sans", sans-serif';
      hudCtx.textAlign = 'center';
      hudCtx.lineJoin = 'round';
      hudCtx.strokeStyle = panic.banner ? '#7F1D1D' : 'rgba(9,13,22,0.94)';
      hudCtx.lineWidth = 11;
      hudCtx.strokeText(activeHeadline, w / 2, 276, w - 72);
      hudCtx.fillStyle = panic.banner
        ? '#FEF08A'
        : state.phase === 'drop' || state.phase === 'payoff'
          ? '#FDE047'
          : '#FFFFFF';
      hudCtx.fillText(activeHeadline, w / 2, 276, w - 72);
      hudCtx.restore();
    }

    // Giant Red 3 - 2 - 1 Countdown
    if (state.countdown !== null) {
      const cu = ((state.progress - 0.825) / 0.07) * 3;
      const frac = cu - Math.floor(cu);
      const pop = 1 + (1 - frac) * 0.3;
      hudCtx.save();
      hudCtx.translate(w / 2, h * 0.43);
      hudCtx.scale(pop, pop);
      hudCtx.font = '900 185px "Noto Sans", "DejaVu Sans", sans-serif';
      hudCtx.textAlign = 'center';
      hudCtx.textBaseline = 'middle';
      hudCtx.lineJoin = 'round';
      hudCtx.strokeStyle = '#FFFFFF';
      hudCtx.lineWidth = 14;
      hudCtx.strokeText(String(state.countdown), 0, 0);
      hudCtx.fillStyle = '#EF4444';
      hudCtx.fillText(String(state.countdown), 0, 0);
      hudCtx.restore();
    }

    hudCtx.restore();
  };

  const renderAt = (timeSec: number): EpisodeRuntimeState => {
    const state = sampleEpisodeState(ep, timeSec);
    const dopamine = evaluateDopamineCue(ep.hud.unit, state.metricValue, ep.hud.peakValue);

    if (atmosphere.cloudUniforms) {
      atmosphere.cloudUniforms.uTime.value = state.timeSec;
    }
    if (animatedWaterUniforms) {
      animatedWaterUniforms.uTime.value = state.timeSec * (1 + state.speedNorm * 1.4);
    }

    // Animate moving 3D cars cruising smoothly along BOTH downtown avenues (chassis + cabin + head/taillights)!
    if (movingCarsMesh) {
      for (let i = 0; i < movingCarsMeta.length; i++) {
        const cm = movingCarsMeta[i];
        let cz = cm.z0 + state.timeSec * cm.speed * cm.dir;
        cz = ((((cz + 280) % 560) + 560) % 560) - 280;
        _dummy.position.set(cm.x, cm.laneY, cz);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(1, 1, 1);
        _dummy.updateMatrix();
        movingCarsMesh.setMatrixAt(i, _dummy.matrix);
        if (movingCarsCabinMesh) {
          _dummy.position.set(cm.x, cm.laneY + 0.54, cz - 0.12 * cm.dir);
          _dummy.updateMatrix();
          movingCarsCabinMesh.setMatrixAt(i, _dummy.matrix);
        }
        if (movingCarHeadlights && movingCarTaillights) {
          _dummy.position.set(cm.x, cm.laneY + 0.04, cz + 2.34 * cm.dir);
          _dummy.updateMatrix();
          movingCarHeadlights.setMatrixAt(i, _dummy.matrix);
          _dummy.position.set(cm.x, cm.laneY + 0.06, cz - 2.34 * cm.dir);
          _dummy.updateMatrix();
          movingCarTaillights.setMatrixAt(i, _dummy.matrix);
        }
      }
      movingCarsMesh.instanceMatrix.needsUpdate = true;
      if (movingCarsCabinMesh) movingCarsCabinMesh.instanceMatrix.needsUpdate = true;
      if (movingCarHeadlights) movingCarHeadlights.instanceMatrix.needsUpdate = true;
      if (movingCarTaillights) movingCarTaillights.instanceMatrix.needsUpdate = true;
    }

    // Blink red aviation beacons on skyscraper spires & swing gantry
    for (let i = 0; i < beaconMeshes.length; i++) {
      beaconMeshes[i].visible = Math.sin(state.timeSec * 3.1 + i * 0.7) > 0.35;
    }

    const panic = getDay1Panic(state.timeSec);

    // Clean, razor-sharp GoPro Chesty SuperView FOV widening up to 99° during 360° over-the-top loop!
    camera.fov =
      ep.day === 1 && panic.looping
        ? clamp(89 + Math.sin(clamp(panic.loopDt / 6.72, 0, 1) * Math.PI) * 10, 82, 100)
        : clamp(82 + state.intensity * 10 + dopamine.punch * 2.2, 80, 96);
    camera.updateProjectionMatrix();

    // Subtle natural chest-mount stabilization shake + amplified slip/crack/loop shudder
    const panicShakeAmp =
      1 + panic.slip * 2.6 + panic.crack * 3.0 + (panic.looping ? 1.8 : 0);
    const shakeX = Math.sin(state.timeSec * 34) * state.cameraShake * 0.03 * panicShakeAmp;
    const shakeY = Math.cos(state.timeSec * 29) * state.cameraShake * 0.025 * panicShakeAmp;

    if (trackCurve) {
      // Nonlinear speed-accelerated position so you visibly accelerate from cruise -> screaming plunge!
      const isSlide = ep.sceneType === 'slide' || ep.sceneType === 'ice_slide';
      const p = state.progress;
      const uRaw = isSlide
        ? p < 0.955
          ? 0.015 + 0.955 * Math.pow(p / 0.955, 1.48)
          : lerp(0.97, 0.996, (p - 0.955) / 0.045)
        : clamp((state.timeSec / ep.durationSec) * 0.96, 0, 0.96);
      const u = clamp(uRaw, 0, 0.996);
      trackCurve.getPointAt(u, _v1);
      trackCurve.getPointAt(Math.min(0.999, u + 0.032), _v2);
      trackCurve.getPointAt(Math.min(0.999, u + 0.068), _v3);
      camera.position.set(_v1.x + shakeX, _v1.y + (isSlide ? 1.25 : 1.85) + shakeY, _v1.z);
      camera.lookAt(_v2.x, _v2.y - (isSlide ? 0.12 : 0.65), _v2.z);
      const bank = clamp((_v3.x - _v2.x) * 0.042, -0.14, 0.14);
      camera.rotation.z += bank;
      // Subtle realistic breathing & feet kick slightly on slide (NO fake bar!)
      rig.root.position.y = Math.sin(state.timeSec * 3.8) * 0.006;
      rig.legsGroup.rotation.x = isSlide ? Math.sin(state.timeSec * 4.5) * 0.035 : 0;
      rig.leftLeg.rotation.x = isSlide ? -0.04 : -0.15;
      rig.rightLeg.rotation.x = isSlide ? -0.04 : -0.15;
      rig.leftArmGroup.rotation.set(0, 0, 0);
      rig.rightArmGroup.rotation.set(0, 0, 0);
    } else if (pendulumTrack && isPendulumScene) {
      if (ep.sceneType === 'bungee') {
        // Real skyscraper launch edge -> crouch -> parabolic plunge -> elastic stretch rebounds!
        const pr = state.progress;
        let by = 232.1;
        let bz = -1.2;
        let pitch = -0.35;
        let legL = -0.25;
        let legR = -0.25;
        if (pr < 0.10) {
          const wu = pr / 0.10;
          bz = lerp(6.0, -1.5, wu);
          by = 232.1 + Math.abs(Math.sin(wu * Math.PI * 6)) * 0.09;
          legL = Math.sin(wu * Math.PI * 6) * 0.18 - 0.25;
          legR = -Math.sin(wu * Math.PI * 6) * 0.18 - 0.25;
          pitch = lerp(-0.18, -0.58, wu);
        } else if (pr < 0.16) {
          // Crouch before jump
          const cu = (pr - 0.10) / 0.06;
          by = 232.1 - Math.sin(cu * Math.PI) * 0.35;
          pitch = -0.92;
        } else {
          // True multi-drop escalating elastic bungee bounce!
          const dropU = (pr - 0.16) / 0.84;
          const cycles = 4;
          const cyc = dropU * cycles;
          const idx = Math.min(cycles - 1, Math.floor(cyc));
          const f = cyc - idx;
          const maxDepth = lerp(75, 255, (idx + 1) / cycles);
          const plunge = Math.sin(f * Math.PI);
          by = 232.1 - plunge * maxDepth + shakeY;
          bz = -4.0 - Math.sin(Math.min(1, dropU * 3) * Math.PI * 0.5) * 4.5;
          pitch = lerp(-0.95, -1.42, plunge);
        }
        camera.position.set(shakeX, by, bz);
        camera.rotation.set(pitch, Math.sin(state.timeSec * 0.5) * 0.05, Math.sin(state.timeSec * 1.1) * 0.04);
        rig.leftLeg.rotation.x = legL;
        rig.rightLeg.rotation.x = legR;
        if (bungeeCordMesh) {
          _v1.copy(bungeeAnchorWorld);
          _v2.set(camera.position.x, camera.position.y + 0.55, camera.position.z + 0.35);
          _v3.subVectors(_v2, _v1);
          const len = Math.max(0.2, _v3.length());
          bungeeCordMesh.position.copy(_v1).addScaledVector(_v3, 0.5);
          bungeeCordMesh.scale.set(1, len, 1);
          bungeeCordMesh.quaternion.setFromUnitVectors(_up, _v3.normalize());
        }
      } else {
        // REAL grounded single-POV Euler-Cromer pendulum arc (+ Day 01 Full 360° Over-the-Top Loop!)
        const pSample = samplePendulumAt(pendulumTrack, state.timeSec);
        let theta = pSample.theta;
        let omega = pSample.omega;

        const windSway =
          panic.gust > 0
            ? Math.sin(state.timeSec * 6.5) * panic.gust * 4.2
            : 0;
        let bobX = Math.sin(state.timeSec * 0.25) * 0.8 + windSway + shakeX;
        const rodZSpan = ep.day === 1 ? Math.min(265, pendulumRodLen * 0.9) : pendulumRodLen;

        // 0-2s vertigo downward hook + mid-climb wind straight-down look!
        const hookLookDown =
          ep.day === 1 && state.timeSec < 2.6
            ? Math.sin(Math.min(1, state.timeSec / 2.6) * Math.PI) * 0.38
            : 0;
        const slipTilt = panic.slip * 0.14;
        const windLookDown = panic.gust * 0.58;

        const rawBobYPre = pivotWorld.y - Math.cos(theta) * pendulumRodLen + shakeY;
        const heightRatio = clamp((rawBobYPre + 34) / 245, 0, 1);
        let pitch =
          state.phase === 'countdown'
            ? -0.44 - Math.sin(state.timeSec * 2.4) * 0.04
            : lerp(-0.10, -0.40, heightRatio) +
              (theta > 0 ? 0.14 * Math.sin(theta) : -0.04 * Math.abs(Math.sin(theta))) -
              hookLookDown -
              slipTilt -
              windLookDown;
        let yaw = Math.sin(state.timeSec * 0.35) * 0.035;
        let rollLag =
          -omega * 0.028 -
          panic.slip * 0.095 +
          panic.gust * Math.sin(state.timeSec * 7.5) * 0.13 +
          panic.crack * Math.sin(state.timeSec * 36) * 0.03;

        // FULL 360° OVER-THE-TOP LOOP (t = 57.28s -> 64.00s):
        // Sweeps continuously over the bar (-90° -> 180° inverted slow-mo above NYC -> 270° dive -> 360° fountain nadir -> upright coast!)
        if (ep.day === 1 && panic.looping) {
          const tLoop = ep.durationSec * 0.895;
          const p0 = samplePendulumAt(pendulumTrack, tLoop);
          const theta0 = p0.theta; // ~ -1.2866 rad
          const pitch0 = -0.44;
          const loopDur = Math.max(1, ep.durationSec - tLoop); // 6.72s
          const u = clamp(panic.loopDt / loopDur, 0, 1);
          const smoothStep = (x: number) => {
            const c = clamp(x, 0, 1);
            return c * c * (3 - 2 * c);
          };

          if (u < 0.42) {
            // 0.00 -> 0.42 (57.28s -> 60.10s): Rocket up past -90° to 180° completely upside-down at y=549m!
            const k = u / 0.42;
            const s = Math.sin(k * Math.PI * 0.5);
            theta = lerp(theta0, -Math.PI + 0.08, s);
            pitch = lerp(pitch0, Math.PI + 0.36, smoothStep(k));
            omega = lerp(-2.2, -0.25, k);
            rollLag = Math.sin(k * Math.PI) * 0.07;
          } else if (u < 0.54) {
            // 0.42 -> 0.54 (60.10s -> 60.91s): Weightless slow-motion hang directly upside-down over Manhattan!
            const k = (u - 0.42) / 0.12;
            theta = lerp(-Math.PI + 0.08, -Math.PI - 0.16, k);
            pitch = lerp(Math.PI + 0.36, Math.PI + 0.44, smoothStep(k));
            omega = -0.35;
            rollLag = Math.sin(panic.loopDt * 2.4) * 0.045;
          } else if (u < 0.87) {
            // 0.54 -> 0.87 (60.91s -> 63.13s): Gravity-accelerated vertical plunge looking straight down -> fountain nadir (-360°)!
            const k = (u - 0.54) / 0.33;
            theta = lerp(-Math.PI - 0.16, -Math.PI * 2, Math.pow(k, 1.38));
            pitch = lerp(Math.PI + 0.44, Math.PI * 2 - 0.10, Math.pow(k, 1.18));
            omega = -2.4 * Math.sin(clamp(k, 0, 1) * Math.PI * 0.55);
            rollLag = Math.sin(k * Math.PI) * 0.06;
          } else {
            // 0.87 -> 1.00 (63.13s -> 64.00s): Upright high-speed coast smoothly past Central Park trees!
            const k = (u - 0.87) / 0.13;
            theta = lerp(-Math.PI * 2, -Math.PI * 2 - 0.44, Math.sin(k * Math.PI * 0.5));
            pitch = lerp(Math.PI * 2 - 0.10, Math.PI * 2 - 0.18, smoothStep(k));
            omega = lerp(-1.8, -0.45, k);
            rollLag = 0;
          }
          yaw = Math.sin(panic.loopDt * 0.9) * 0.03;
        }

        const rawBobY = pivotWorld.y - Math.cos(theta) * pendulumRodLen + shakeY;
        const bobY =
          ep.day === 1 && panic.looping
            ? clamp(rawBobY, -29, pivotWorld.y + pendulumRodLen + 10)
            : clamp(rawBobY, -29, pivotWorld.y - 28);
        const bobZ = Math.sin(theta) * rodZSpan;

        camera.position.set(bobX, bobY, bobZ);
        // Gimbal-lock-free quaternion orientation matching YXZ Euler across full 360 degrees
        _qYaw.setFromAxisAngle(_up, yaw);
        _qPitch.setFromAxisAngle(_right, pitch);
        _v3.set(0, 0, 1);
        _qRoll.setFromAxisAngle(_v3, rollLag);
        camera.quaternion.copy(_qYaw).multiply(_qPitch).multiply(_qRoll);
        camera.updateMatrixWorld(true);

        // Day 01 realistic arm tension, adrenaline tremble & inverted 360° grip pull
        if (ep.day === 1) {
          const tremble = state.intensity > 0.45 ? Math.sin(state.timeSec * 46) * (state.intensity - 0.45) * 0.022 : 0;
          if (panic.looping) {
            const gPull = Math.sin(clamp(panic.loopDt / 6.72, 0, 1) * Math.PI) * 0.024;
            rig.leftArmGroup.position.set(0, -gPull + tremble * 0.6, 0);
            rig.rightArmGroup.position.set(0, -gPull + tremble * 0.6, 0);
            rig.leftArmGroup.rotation.set(gPull * 1.4, 0, -0.02);
            rig.rightArmGroup.rotation.set(gPull * 1.4, 0, 0.02);
          } else {
            rig.leftArmGroup.position.set(0, -panic.slip * 0.088 + tremble, 0);
            rig.rightArmGroup.position.set(0, (panic.crack > 0.1 ? Math.sin(state.timeSec * 58) * 0.014 : 0) + tremble, 0);
            rig.leftArmGroup.rotation.set(panic.slip * 0.10, 0, -panic.slip * 0.07);
            rig.rightArmGroup.rotation.set(0, 0, panic.crack * Math.sin(state.timeSec * 44) * 0.04);
          }
        }

        // REAL WORLD-SPACE interlocking galvanized chain links (100% locked around the full 360° loop!)
        if (ep.day === 1 && chainLinkMeshes.length === 2) {
          const shackles = [rig.leftShackle, rig.rightShackle];
          const sheaveXs = [-2.4, 2.4];
          const slackAmt =
            state.phase === 'countdown'
              ? 0.55
              : panic.looping
                ? clamp(0.08 + Math.exp(-Math.pow((panic.loopDt - 2.9) / 0.85, 2)) * 0.28, 0.04, 0.36)
                : clamp(1.0 - Math.abs(omega) * 1.45 + panic.slip * 0.45, 0.04, 0.95);
          const _chainAxis = new THREE.Vector3();
          const _basisSide = new THREE.Vector3();
          const _basisPerp = new THREE.Vector3();
          const _basisMat = new THREE.Matrix4();
          const _baseQuat = new THREE.Quaternion();
          const _twistQuat = new THREE.Quaternion();
          const _seatAnchor = new THREE.Vector3();

          for (let i = 0; i < 2; i++) {
            const side = i === 0 ? -1 : 1;
            shackles[i].getWorldPosition(_v1);
            _v2.set(sheaveXs[i], pivotWorld.y, pivotWorld.z);
            _v3.subVectors(_v2, _v1);
            const totalLen = Math.max(0.5, _v3.length());
            _chainAxis.copy(_v3).normalize();
            // Continuous singularity-free orthogonal frame for any 360° angle (even vertical inverted -Y!)
            _basisPerp.crossVectors(_right, _chainAxis);
            if (_basisPerp.lengthSq() < 0.0001) {
              _basisPerp.crossVectors(_fwd, _chainAxis);
            }
            _basisPerp.normalize();
            _basisSide.crossVectors(_chainAxis, _basisPerp).normalize();
            _basisMat.makeBasis(_basisSide, _chainAxis, _basisPerp);
            _baseQuat.setFromRotationMatrix(_basisMat);

            // Near high-detail alternating 90° interlocking chain links
            const pitchNear = 0.052;
            const nearMesh = chainLinkMeshes[i];
            const jitterAmp = panic.crack > 0.1 && i === 1 ? 0.026 : 0.012;
            for (let k = 0; k < CHAIN_NEAR_LINKS; k++) {
              const d = k * pitchNear;
              if (d > totalLen) {
                _dummy.scale.setScalar(0);
                _dummy.updateMatrix();
                nearMesh.setMatrixAt(k, _dummy.matrix);
                continue;
              }
              const env = Math.sin(Math.min(1, d / 12.0) * Math.PI);
              const rattle =
                slackAmt *
                env *
                (Math.sin(state.timeSec * 22.0 + k * 0.65 + i * 2.1) * jitterAmp +
                  Math.cos(state.timeSec * 12.5 - k * 0.35 + i) * 0.008);
              const catBow = slackAmt * env * 0.055;
              _dummy.position.copy(_v1).addScaledVector(_chainAxis, d);
              _dummy.position.x += rattle + side * catBow * 0.28;
              _dummy.position.z += catBow * 0.4 + rattle * 0.55;
              _twistQuat.setFromAxisAngle(_up, (k % 2) * (Math.PI * 0.5) + Math.sin(state.timeSec * 9 + k * 0.3) * slackAmt * 0.12);
              _dummy.quaternion.copy(_baseQuat).multiply(_twistQuat);
              _dummy.scale.setScalar(1);
              _dummy.updateMatrix();
              nearMesh.setMatrixAt(k, _dummy.matrix);
            }
            nearMesh.instanceMatrix.needsUpdate = true;

            // Upper extension interlocking steel links continuing cleanly to overhead gantry pulley sheave!
            const startUpper = Math.min(totalLen, CHAIN_NEAR_LINKS * pitchNear);
            const remLen = Math.max(0.1, totalLen - startUpper);
            const upperMesh = chainUpperMeshes[i];
            const pitchUpper = remLen / CHAIN_UPPER_LINKS;
            const upperScale = clamp(pitchUpper / 2.05, 0.4, 2.2);
            for (let k = 0; k < CHAIN_UPPER_LINKS; k++) {
              const d = startUpper + (k + 0.5) * pitchUpper;
              const u = d / totalLen;
              const bow = slackAmt * Math.sin(u * Math.PI) * 1.1;
              _dummy.position.copy(_v1).addScaledVector(_chainAxis, d);
              _dummy.position.z += bow;
              _twistQuat.setFromAxisAngle(_up, (k % 2) * (Math.PI * 0.5));
              _dummy.quaternion.copy(_baseQuat).multiply(_twistQuat);
              _dummy.scale.set(upperScale * 0.65, upperScale, upperScale * 0.65);
              _dummy.updateMatrix();
              upperMesh.setMatrixAt(k, _dummy.matrix);
            }
            upperMesh.instanceMatrix.needsUpdate = true;

            // Lower seat chains always remain securely locked from fist down to swing seat!
            const lowerMesh = lowerChainMeshes[i];
            lowerMesh.visible = true;
            _seatAnchor.set(side * 0.245, -0.50, -0.54);
            _seatAnchor.applyMatrix4(camera.matrixWorld);
            _v3.subVectors(_v1, _seatAnchor);
            const lLen = Math.max(0.1, _v3.length());
            const lAxis = _v3.normalize();
            const lBase = new THREE.Quaternion().setFromUnitVectors(_up, lAxis);
            for (let k = 0; k < 9; k++) {
              const f = (k + 0.5) / 9;
              _dummy.position.copy(_seatAnchor).addScaledVector(lAxis, f * lLen);
              _twistQuat.setFromAxisAngle(_up, (k % 2) * (Math.PI * 0.5));
              _dummy.quaternion.copy(lBase).multiply(_twistQuat);
              _dummy.scale.setScalar(1.0);
              _dummy.updateMatrix();
              lowerMesh.setMatrixAt(k, _dummy.matrix);
            }
            lowerMesh.instanceMatrix.needsUpdate = true;
          }
        } else if (cableMeshes.length === 2) {
          const shackles = [rig.leftShackle, rig.rightShackle];
          const sheaveXs = [-2.4, 2.4];
          for (let i = 0; i < 2; i++) {
            shackles[i].getWorldPosition(_v1);
            _v2.set(sheaveXs[i], pivotWorld.y, pivotWorld.z);
            _v3.subVectors(_v2, _v1);
            const len = Math.max(0.2, _v3.length());
            cableMeshes[i].position.copy(_v1).addScaledVector(_v3, 0.5);
            cableMeshes[i].scale.set(1, len, 1);
            cableMeshes[i].quaternion.setFromUnitVectors(_up, _v3.normalize());
          }
        }
        rig.root.position.y = Math.sin(state.timeSec * 3.8) * 0.007;
        // Authentic human leg inertia through all 360°!
        rig.legsGroup.rotation.x = ep.day === 1
          ? clamp(-omega * 0.07 + Math.sin(state.timeSec * 6.5) * (0.01 + Math.abs(omega) * 0.018), -0.18, 0.10)
          : -omega * 0.12;
        if (ep.day === 1) {
          const brace = panic.looping ? 0.04 : 0;
          rig.leftLeg.rotation.x = -0.15 + brace + Math.sin(state.timeSec * 4.2) * 0.025;
          rig.rightLeg.rotation.x = -0.15 + brace - Math.sin(state.timeSec * 3.9) * 0.025;
        }
      }
    } else if (ep.sceneType === 'tunnel') {
      camera.position.set(
        Math.sin(state.timeSec * 1.3) * 1.8 + shakeX,
        Math.cos(state.timeSec * 1.1) * 1.2 + shakeY,
        -(state.travelDist * 1.4) % 480
      );
      camera.lookAt(
        Math.sin(state.timeSec * 1.3 + 0.5) * 3.0,
        Math.cos(state.timeSec * 1.1 + 0.5) * 2.0,
        camera.position.z - 28
      );
      for (let i = 0; i < dynamicRingMeshes.length; i++) {
        const ring = dynamicRingMeshes[i];
        while (ring.position.z > camera.position.z + 10) ring.position.z -= 42 * 12;
        while (ring.position.z < camera.position.z - 490) ring.position.z += 42 * 12;
      }
    } else if (ep.sceneType === 'trampoline') {
      // Exaggerated, joyful, thrilling viral trampoline POV:
      // Crouch & mat bowl -> rocket sky-tilt UP through clouds -> apex peek STRAIGHT DOWN -> screaming plunge back to crosshair!
      const p = state.progress;
      const bounceEdges = [0, 0.09, 0.20, 0.33, 0.47, 0.62, 0.79, 1.0];
      const bounceHeights = [28, 64, 128, 225, 360, 530, 760];
      let seg = 0;
      while (seg < bounceEdges.length - 2 && p > bounceEdges[seg + 1]) seg++;
      const f = clamp((p - bounceEdges[seg]) / (bounceEdges[seg + 1] - bounceEdges[seg]), 0, 1);
      const airArc = Math.pow(4 * f * (1 - f), 0.92);
      const compression = f < 0.10 ? Math.sin((f / 0.10) * Math.PI) : f > 0.90 ? Math.sin(((1 - f) / 0.10) * Math.PI) : 0;
      if (trampMatMesh) {
        trampMatMesh.position.y = 0.08 - compression * 2.4;
      }
      const y = -30.5 + airArc * bounceHeights[seg] - compression * 2.3;
      let pitch = -0.38;
      if (f < 0.10) {
        pitch = lerp(-0.32, -0.58, compression);
      } else if (f < 0.30) {
        const upU = (f - 0.10) / 0.20;
        pitch = lerp(-0.32, 0.34, Math.sin(upU * Math.PI * 0.5));
      } else if (f < 0.56) {
        const overU = (f - 0.30) / 0.26;
        pitch = lerp(0.34, -1.22, overU * overU * (3 - 2 * overU));
      } else if (f < 0.90) {
        const dnU = (f - 0.56) / 0.34;
        pitch = lerp(-1.22, -1.08, dnU);
      } else {
        const landU = (f - 0.90) / 0.10;
        pitch = lerp(-1.08, -0.45, landU);
      }
      const driftZ = Math.sin(state.timeSec * 0.4) * 2.8;
      const driftX = Math.cos(state.timeSec * 0.32) * 2.2;
      camera.position.set(driftX + shakeX, y, driftZ + 6.5 * (1 - Math.min(1, airArc * 1.4)));
      camera.rotation.set(pitch, Math.sin(state.timeSec * 0.3) * 0.12, Math.sin(f * Math.PI * 2) * 0.03);
      const armLift = f > 0.1 && f < 0.45 ? Math.sin(((f - 0.1) / 0.35) * Math.PI) * 0.18 : 0;
      rig.leftArmGroup.rotation.set(armLift, 0, 0.08 * airArc - compression * 0.06);
      rig.rightArmGroup.rotation.set(armLift, 0, -0.08 * airArc + compression * 0.06);
      const kneeBend = compression * 0.52 + (f > 0.35 && f < 0.65 ? 0.28 : 0);
      rig.leftLeg.rotation.x = -0.16 - kneeBend;
      rig.rightLeg.rotation.x = -0.16 - kneeBend;
    } else if (ep.sceneType === 'drop') {
      // REAL 3-tier diving tower walk-out -> planted edge peek -> crouch -> parabolic leap off 500m board!
      const p = state.progress;
      let y = 16.0;
      let z = 0.0;
      let pitch = -0.3;
      let legL = -0.35;
      let legR = -0.35;
      let armSpread = 0;
      let boardFlex = 0;
      let activeBoardIdx = 0;

      let armLift = 0;
      if (p < 0.12) {
        // Walk forward out onto Tier 1 (25m) diving board with natural arm sway!
        const wu = p / 0.12;
        z = lerp(0.5, -12.6, wu);
        const stepPhase = wu * Math.PI * 10;
        y = 16.0 + Math.abs(Math.sin(stepPhase)) * 0.14;
        legL = -0.28 + Math.sin(stepPhase) * 0.24;
        legR = -0.28 - Math.sin(stepPhase) * 0.24;
        armLift = Math.sin(stepPhase) * 0.08;
        pitch = lerp(-0.18, -0.46, wu);
        activeBoardIdx = 0;
      } else if (p < 0.23) {
        // Real springboard test-bounce #1 at 25m so you FEEL the board launch you UP!
        const bu = (p - 0.12) / 0.11;
        const arc = Math.sin(bu * Math.PI);
        boardFlex = bu < 0.18 ? -Math.sin((bu / 0.18) * Math.PI) * 0.095 : Math.sin(bu * Math.PI * 3) * Math.exp(-bu * 3) * 0.05;
        const hop = bu < 0.15 ? -Math.sin((bu / 0.15) * Math.PI) * 0.85 : Math.sin(((bu - 0.15) / 0.85) * Math.PI) * 11.5;
        z = -12.6;
        y = 16.0 + hop;
        pitch = bu < 0.45 ? lerp(-0.46, 0.26, arc) : lerp(0.26, -0.95, (bu - 0.45) / 0.55);
        armLift = arc * 0.35;
        legL = -0.35 - (bu < 0.18 ? 0.35 : 0.15 * arc);
        legR = -0.35 - (bu < 0.18 ? 0.35 : 0.15 * arc);
        activeBoardIdx = 0;
      } else if (p < 0.31) {
        // Swift climb up steel lattice tower to Tier 2 (200m)!
        const cu = (p - 0.23) / 0.08;
        y = lerp(16.0, 100.0, cu * cu * (3 - 2 * cu));
        z = 0.8;
        pitch = lerp(-0.55, 0.18, Math.sin(cu * Math.PI));
      } else if (p < 0.41) {
        // Walk out onto Tier 2 (200m) diving board
        const wu = (p - 0.31) / 0.10;
        z = lerp(0.5, -12.8, wu);
        const stepPhase = wu * Math.PI * 9;
        y = 100.0 + Math.abs(Math.sin(stepPhase)) * 0.14;
        legL = -0.28 + Math.sin(stepPhase) * 0.22;
        legR = -0.28 - Math.sin(stepPhase) * 0.22;
        armLift = Math.sin(stepPhase) * 0.08;
        pitch = lerp(-0.2, -0.58, wu);
        activeBoardIdx = 1;
      } else if (p < 0.50) {
        // Bigger springboard bounce #2 right on the 200m edge!
        const bu = (p - 0.41) / 0.09;
        const arc = Math.sin(bu * Math.PI);
        boardFlex = bu < 0.18 ? -Math.sin((bu / 0.18) * Math.PI) * 0.12 : Math.sin(bu * Math.PI * 3.5) * Math.exp(-bu * 3) * 0.06;
        const hop = bu < 0.15 ? -Math.sin((bu / 0.15) * Math.PI) * 1.1 : Math.sin(((bu - 0.15) / 0.85) * Math.PI) * 18.0;
        z = -12.8;
        y = 100.0 + hop;
        pitch = bu < 0.45 ? lerp(-0.58, 0.30, arc) : lerp(0.30, -1.06, (bu - 0.45) / 0.55);
        armLift = arc * 0.42;
        legL = -0.35 - (bu < 0.18 ? 0.38 : 0.2 * arc);
        legR = -0.35 - (bu < 0.18 ? 0.38 : 0.2 * arc);
        activeBoardIdx = 1;
      } else if (p < 0.58) {
        // Dramatic rocket climb through clouds to Tier 3 (500m summit!)
        const cu = (p - 0.50) / 0.08;
        y = lerp(100.0, 212.0, cu * cu * (3 - 2 * cu));
        z = 0.8;
        pitch = lerp(-0.5, 0.2, Math.sin(cu * Math.PI));
      } else if (p < 0.72) {
        // Walk cautiously out to the VERY tip of the 500m board
        const wu = (p - 0.58) / 0.14;
        z = lerp(0.5, -13.3, wu);
        const stepPhase = wu * Math.PI * 10;
        y = 212.0 + Math.abs(Math.sin(stepPhase)) * 0.12;
        legL = -0.28 + Math.sin(stepPhase) * 0.2;
        legR = -0.28 - Math.sin(stepPhase) * 0.2;
        armLift = Math.sin(stepPhase) * 0.07;
        pitch = lerp(-0.24, -0.78, wu);
        activeBoardIdx = 2;
      } else if (p < 0.825) {
        // Planted edge peek over the tiny ocean bullseye far below the clouds!
        z = -13.3;
        y = 212.0 + Math.sin(state.timeSec * 1.8) * 0.04;
        pitch = -0.82 - Math.sin((p - 0.72) / 0.105 * Math.PI) * 0.22;
        activeBoardIdx = 2;
      } else if (p < 0.895) {
        // Countdown 3-2-1: BIG knee-bend crouch & springboard bending deeply downward!
        const cu = (p - 0.825) / 0.07;
        const crouch = Math.sin(Math.min(1, cu * 1.15) * Math.PI * 0.5);
        boardFlex = -crouch * 0.14;
        z = -13.3;
        y = 212.0 - crouch * 1.8;
        pitch = lerp(-0.78, -0.58, crouch);
        legL = -0.36 - crouch * 0.42;
        legR = -0.36 - crouch * 0.42;
        armSpread = -crouch * 0.16;
        armLift = -crouch * 0.18;
        activeBoardIdx = 2;
      } else if (p < 0.962) {
        // MASSIVE EXAGGERATED UPWARD SKY LAUNCH (+38m!) -> slow-mo apex rollover -> roaring plunge!
        const fu = (p - 0.895) / 0.067;
        boardFlex = Math.sin(Math.min(1, fu * 7) * Math.PI * 2) * Math.exp(-fu * 4.5) * 0.12;
        if (fu < 0.34) {
          const lu = fu / 0.34;
          const upArc = Math.sin(lu * Math.PI * 0.5);
          y = 212.0 + upArc * 38.0;
          z = lerp(-13.3, -20.5, lu);
          pitch = lerp(-0.35, 0.36, Math.sin(lu * Math.PI));
          armLift = upArc * 0.62;
          armSpread = upArc * 0.32;
          legL = lerp(-0.62, -0.38, lu);
          legR = lerp(-0.62, -0.38, lu);
        } else {
          const du = (fu - 0.34) / 0.66;
          y = 250.0 - Math.pow(du, 1.82) * 281.0;
          z = lerp(-20.5, -28.0, du);
          pitch = lerp(0.05, -1.44, Math.min(1, du * 2.1));
          armLift = lerp(0.55, 0.18, Math.min(1, du * 2.2));
          armSpread = lerp(0.32, 0.42, du);
          legL = lerp(-0.38, -0.05, Math.min(1, du * 2.4));
          legR = lerp(-0.38, -0.05, Math.min(1, du * 2.4));
        }
        activeBoardIdx = 2;
      } else {
        // Explosive ocean splashdown deceleration inside the target bullseye!
        const su = (p - 0.962) / 0.038;
        y = lerp(-31.0, -34.8, su);
        z = -28.0;
        pitch = -1.2;
      }

      for (let b = 0; b < divingBoards.length; b++) {
        divingBoards[b].rotation.x = b === activeBoardIdx ? boardFlex : 0;
      }
      camera.position.set(shakeX, y + shakeY, z);
      camera.rotation.set(pitch, Math.sin(state.timeSec * 0.4) * 0.025, 0);
      rig.root.position.y = Math.sin(state.timeSec * 2.2) * 0.005;
      rig.legsGroup.rotation.x = 0;
      rig.leftLeg.rotation.x = legL;
      rig.rightLeg.rotation.x = legR;
      rig.leftArmGroup.rotation.set(clamp(armLift, -0.1, 0.16), 0, clamp(armSpread, -0.08, 0.12));
      rig.rightArmGroup.rotation.set(clamp(armLift, -0.1, 0.16), 0, -clamp(armSpread, -0.08, 0.12));
    } else if (ep.sceneType === 'elevator') {
      const y =
        state.phase === 'drop'
          ? lerp(280, 12, (state.progress - 0.895) / 0.065)
          : lerp(10, 290, state.intensity);
      camera.position.set(shakeX, y, 3.2);
      camera.rotation.set(-0.18 - state.intensity * 0.4, Math.sin(state.timeSec * 0.4) * 0.12, 0);
    } else {
      const z = -(state.travelDist * 0.45) % 160;
      const y =
        ep.sceneType === 'escalator'
          ? 12 + state.intensity * 62
          : 58 - state.intensity * 12;
      camera.position.set(Math.sin(state.timeSec * 1.4) * 0.9 + shakeX, y + shakeY, z);
      camera.rotation.set(
        ep.sceneType === 'escalator' ? 0.18 - state.intensity * 0.5 : -0.35 - state.intensity * 0.35,
        Math.sin(state.timeSec * 0.6) * 0.08,
        Math.sin(state.timeSec * 1.8) * (ep.sceneType === 'bridge' ? 0.1 : 0.03)
      );
      rig.root.position.y = Math.sin(state.timeSec * 3.8) * 0.008;
      rig.legsGroup.rotation.x = Math.sin(state.timeSec * 3.2) * 0.05;
    }

    // Keep air particles very subtle (zero snow dots blocking crisp daylight view!)
    const arr = pGeo.attributes.position.array as Float32Array;
    for (let i = 0; i < pCount; i++) {
      arr[i * 3 + 2] = ((i * 2.7 + state.travelDist * 2.4) % 124) - 142;
    }
    pGeo.attributes.position.needsUpdate = true;
    pMat.opacity = ep.day === 1 ? clamp(state.speedNorm * 0.22, 0.0, 0.22) : clamp(0.16 + state.speedNorm * 0.4, 0.16, 0.56);

    if (!(atmosphere.sky instanceof Sky)) {
      atmosphere.sky.position.copy(camera.position);
    }

    // Direct, crisp, native forward WebGL render — ZERO blur pass, ZERO RGB smear!
    renderer.render(scene, camera);
    drawHud(state);
    return state;
  };

  const dispose = () => {
    textures.forEach((t) => t.dispose());
    scene.traverse((obj) => {
      const m = obj as THREE.Mesh | THREE.Points;
      if ((m as THREE.Mesh).isMesh || (m as THREE.Points).isPoints) {
        m.geometry?.dispose();
        if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
        else m.material?.dispose();
      }
    });
    renderer.dispose();
  };

  return { renderAt, dispose, isSoftwareGl };
}
