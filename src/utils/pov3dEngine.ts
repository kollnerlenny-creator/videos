import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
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

// Reusable math objects (zero GC inside animation loop)
const _dummy = new THREE.Object3D();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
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
/* PROCEDURAL HIGH-RES PBR TEXTURES (ALBEDO + BUMP/ROUGHNESS + EMISSIVE)      */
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
  // Subtle quilted seam ridges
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

  // Fine pebbled grain leather
  for (let i = 0; i < 2400; i++) {
    const x = seeded(i * 7) * size;
    const y = seeded(i * 19) * size;
    const r = 1 + seeded(i * 31) * 2.2;
    const shade = seeded(i * 11) > 0.5;
    ctx.fillStyle = shade ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    bctx.fillStyle = shade ? '#9B9B9B' : '#656565';
    bctx.beginPath();
    bctx.arc(x, y, r, 0, Math.PI * 2);
    bctx.fill();
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const bumpMap = new THREE.CanvasTexture(b);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  return { map, bumpMap };
}

function makeSkyscraperFacadeMaps(
  theme: 'glass_blue' | 'limestone_warm' | 'steel_silver'
): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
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

  // Authentic bright sunlit architectural base
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  if (theme === 'glass_blue') {
    grad.addColorStop(0, '#7EB4DF');
    grad.addColorStop(0.45, '#4F84B4');
    grad.addColorStop(1, '#31587D');
    rctx.fillStyle = '#242424';
  } else if (theme === 'limestone_warm') {
    grad.addColorStop(0, '#E3D7C3');
    grad.addColorStop(0.55, '#CFC1A9');
    grad.addColorStop(1, '#B3A38B');
    rctx.fillStyle = '#B8B8B8';
  } else {
    grad.addColorStop(0, '#A6B5C6');
    grad.addColorStop(0.5, '#728397');
    grad.addColorStop(1, '#4C5B6E');
    rctx.fillStyle = '#383838';
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  rctx.fillRect(0, 0, w, h);

  const cols = theme === 'limestone_warm' ? 12 : 16;
  const rows = theme === 'limestone_warm' ? 36 : 44;
  const cw = w / cols;
  const rh = h / rows;

  for (let r = 0; r < rows; r++) {
    const floorSkyTint = seeded(r * 23) * 0.14;
    for (let col = 0; col < cols; col++) {
      const n = seeded(r * 37 + col * 17 + (theme === 'steel_silver' ? 99 : 0));
      const px = col * cw + (theme === 'limestone_warm' ? 5 : 3);
      const py = r * rh + (theme === 'limestone_warm' ? 6 : 4);
      const pw = cw - (theme === 'limestone_warm' ? 10 : 6);
      const ph = rh - (theme === 'limestone_warm' ? 11 : 7);

      if (theme === 'limestone_warm') {
        // Recessed cool sky-reflecting windows inside bright warm stone piers
        ctx.fillStyle = n > 0.65 ? '#5E85AC' : n > 0.25 ? '#436282' : '#2D4359';
        ctx.fillRect(px, py, pw, ph);
        // Subtle sunlit sky reflection strip along top of each pane
        ctx.fillStyle = 'rgba(219, 238, 255, 0.35)';
        ctx.fillRect(px, py, pw, ph * 0.38);
        rctx.fillStyle = '#222222';
        rctx.fillRect(px, py, pw, ph);
      } else {
        // Curtain-wall glass panel sky & cloud reflection variation
        const tint = n + floorSkyTint;
        if (tint > 0.78) {
          ctx.fillStyle = theme === 'glass_blue' ? '#CBE5FC' : '#DDE7F2';
        } else if (tint > 0.45) {
          ctx.fillStyle = theme === 'glass_blue' ? '#6AA0CF' : '#8BA0B7';
        } else {
          ctx.fillStyle = theme === 'glass_blue' ? '#36608A' : '#43556B';
        }
        ctx.fillRect(px, py, pw, ph);
        // Crisp interior blind stripe on occasional offices
        if (n < 0.22) {
          ctx.fillStyle = 'rgba(241, 245, 249, 0.45)';
          ctx.fillRect(px, py, pw, ph * 0.42);
        }
      }
      // Subtle daytime warm reflection cue in emissive (very gentle!)
      if (n > 0.88) {
        ectx.fillStyle = '#E0F2FE';
        ectx.fillRect(px, py, pw, ph);
      }
    }

    // Crisp horizontal floor slab / aluminum spandrel band
    const slabColor =
      theme === 'limestone_warm'
        ? '#EDE3D2'
        : theme === 'glass_blue'
          ? '#DCE8F5'
          : '#CBD5E1';
    ctx.fillStyle = slabColor;
    ctx.fillRect(0, r * rh, w, theme === 'limestone_warm' ? 6 : 4);
    // Thin crisp shadow lip under slab for real 3D architectural relief
    ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
    ctx.fillRect(0, r * rh + (theme === 'limestone_warm' ? 6 : 4), w, 2);
    rctx.fillStyle = '#B8B8B8';
    rctx.fillRect(0, r * rh, w, 5);
  }

  // Crisp vertical aluminum mullions
  ctx.fillStyle = theme === 'limestone_warm' ? '#E5DACA' : '#E2E8F0';
  rctx.fillStyle = '#C8C8C8';
  for (let col = 0; col <= cols; col++) {
    const mx = col * cw - 1.5;
    ctx.fillRect(mx, 0, theme === 'limestone_warm' ? 5 : 2.5, h);
    rctx.fillRect(mx, 0, 3, h);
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
  return { map, emissiveMap, roughnessMap };
}

function makeParkGrassTexture(): THREE.CanvasTexture {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  // Rich natural sunlit mowed lawn stripes
  const stripeW = s / 8;
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#2F7033' : '#265E2B';
    ctx.fillRect(i * stripeW, 0, stripeW, s);
  }
  // Fine crisp grass blade micro-texture (prevents flat cartoon look!)
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle =
      i % 3 === 0
        ? 'rgba(104, 178, 82, 0.24)'
        : i % 3 === 1
          ? 'rgba(18, 52, 22, 0.28)'
          : 'rgba(148, 198, 96, 0.14)';
    ctx.fillRect(seeded(i * 7) * s, seeded(i * 19) * s, 2, 4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 18);
  return tex;
}

function makeStoneWalkwayTexture(): THREE.CanvasTexture {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ABA393';
  ctx.fillRect(0, 0, s, s);
  const rows = 16;
  const cols = 8;
  const rh = s / rows;
  const cw = s / cols;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const shade = 152 + Math.floor(seeded(r * 19 + col * 11) * 28);
      ctx.fillStyle = `rgb(${shade}, ${shade - 4}, ${shade - 12})`;
      ctx.fillRect(col * cw + off + 2, r * rh + 2, cw - 4, rh - 4);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 24);
  return tex;
}

function makeCityStreetTexture(): THREE.CanvasTexture {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  // Bright sunlit concrete city block pads
  ctx.fillStyle = '#7E8794';
  ctx.fillRect(0, 0, s, s);

  for (let i = 0; i < 4200; i++) {
    ctx.fillStyle = seeded(i * 11) > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.05)';
    ctx.fillRect(seeded(i * 7) * s, seeded(i * 19) * s, 2, 2);
  }

  // Crisp sunlit avenues, concrete curbs & white crosswalk markings
  for (let i = 0; i < s; i += 128) {
    // Pale concrete sidewalks
    ctx.fillStyle = '#B8C0CA';
    ctx.fillRect(i, 0, 30, s);
    ctx.fillRect(0, i, s, 30);
    // Medium slate asphalt roadbed
    ctx.fillStyle = '#47515E';
    ctx.fillRect(i + 5, 0, 20, s);
    ctx.fillRect(0, i + 5, s, 20);
    // Crisp white lane markings
    ctx.fillStyle = 'rgba(248, 250, 252, 0.72)';
    for (let d = 0; d < s; d += 18) {
      ctx.fillRect(i + 14, d, 2, 9);
      ctx.fillRect(d, i + 14, 9, 2);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(18, 18);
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
    if (ep.environment === 'city') {
      // Crisp, vivid sunlit blue-to-warm-golden sky dome (zero white blowout!)
      const phi = THREE.MathUtils.degToRad(90 - 24);
      const theta = THREE.MathUtils.degToRad(118);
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
            vec3 horizon = vec3(0.95, 0.80, 0.62);
            vec3 midSky  = vec3(0.35, 0.64, 0.96);
            vec3 zenith  = vec3(0.11, 0.34, 0.78);
            vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.28, h));
            col = mix(col, zenith, smoothstep(0.22, 0.85, h));

            // Crisp solar glow & golden halo off to the side
            float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
            col += vec3(1.0, 0.85, 0.58) * pow(sunDot, 12.0) * 0.42;
            col += vec3(1.0, 0.98, 0.90) * smoothstep(0.996, 0.9992, sunDot) * 1.1;

            // Delicate high-altitude cirrus wisps
            if (d.y > 0.06) {
              vec2 cuv = d.xz / (d.y + 0.18) * 1.6;
              float wisp = vnoise(cuv * 2.2) * 0.6 + vnoise(cuv * 5.0) * 0.4;
              float mask = smoothstep(0.56, 0.82, wisp) * smoothstep(0.06, 0.24, d.y) * 0.42;
              col = mix(col, vec3(1.0, 0.97, 0.92), mask);
            }
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      });
      sky = new THREE.Mesh(skyGeo, skyMat);
      scene.add(sky);
    } else {
      const pSky = new Sky();
      pSky.scale.setScalar(4200);
      const u = pSky.material.uniforms;
      u['turbidity'].value = isGolden ? 3.8 : isOcean ? 4.2 : 5.2;
      u['rayleigh'].value = isGolden ? 1.8 : 1.4;
      u['mieCoefficient'].value = isGolden ? 0.0045 : 0.004;
      u['mieDirectionalG'].value = 0.82;
      const elevation = isGolden ? 12 : isOcean ? 32 : 20;
      const azimuth = isGolden ? 132 : 155;
      const phi = THREE.MathUtils.degToRad(90 - elevation);
      const theta = THREE.MathUtils.degToRad(azimuth);
      sunDir.setFromSphericalCoords(1, phi, theta);
      u['sunPosition'].value.copy(sunDir);
      sky = pSky;
      scene.add(pSky);
    }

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
          uSunColor: { value: new THREE.Color(isGolden ? '#FFD6A5' : '#FFFFFF') },
          uShadowColor: { value: new THREE.Color(isGolden ? '#7E8BA3' : '#CBD5E1') },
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
      cloudLayer.position.y =
        ep.environment === 'city'
          ? 28
          : ep.environment === 'ocean'
            ? 295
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
  leftWrist: THREE.Vector3;
  rightWrist: THREE.Vector3;
  legsGroup: THREE.Group;
  gripBar: THREE.Group;
  skisGroup: THREE.Group;
} {
  const root = new THREE.Group();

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

  const attachAnatomicalArm = (side: number, wristPos: THREE.Vector3) => {
    const elbow = new THREE.Vector3(side * 0.34, -0.44, -0.42);
    const shoulder = new THREE.Vector3(side * 0.46, -0.78, -0.1);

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
      root.add(seg);
    };

    buildSegment(wristPos, elbow, 0.036, 0.048);
    buildSegment(elbow, shoulder, 0.048, 0.068);
  };

  const leftHand = makeRealisticHand(-1);
  const rightHand = makeRealisticHand(1);
  root.add(leftHand, rightHand);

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
  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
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
    leg.rotation.x = -0.15;
    legsGroup.add(leg);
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
  const showBar =
    ep.sceneType === 'slide' ||
    ep.sceneType === 'ice_slide' ||
    ep.sceneType === 'coaster' ||
    ep.sceneType === 'tunnel' ||
    ep.sceneType === 'zipline';
  const showSkis = ep.sceneType === 'ski';

  gripBar.visible = showBar;
  skisGroup.visible = showSkis;
  legsGroup.visible = isSwing || ep.sceneType === 'drop' || ep.sceneType === 'trampoline';

  const leftWrist = new THREE.Vector3();
  const rightWrist = new THREE.Vector3();

  if (isSwing) {
    leftWrist.set(-0.24, -0.17, -0.68);
    rightWrist.set(0.24, -0.17, -0.68);
  } else if (showBar) {
    gripBar.position.set(0, -0.26, -0.76);
    leftWrist.set(-0.18, -0.26, -0.76);
    rightWrist.set(0.18, -0.26, -0.76);
  } else if (showSkis) {
    leftWrist.set(-0.24, -0.3, -0.74);
    rightWrist.set(0.24, -0.3, -0.74);
  } else {
    leftWrist.set(-0.23, -0.24, -0.76);
    rightWrist.set(0.23, -0.24, -0.76);
  }

  leftHand.position.copy(leftWrist);
  rightHand.position.copy(rightWrist);
  attachAnatomicalArm(-1, leftWrist);
  attachAnatomicalArm(1, rightWrist);

  // Compact brushed-steel D-ring shackles gripping the swing cables right above gloved wrists
  if (isSwing) {
    for (const wx of [leftWrist.x, rightWrist.x]) {
      const shackle = new THREE.Mesh(
        new THREE.TorusGeometry(0.024, 0.0065, 8, 16),
        metalMat
      );
      shackle.position.set(wx, leftWrist.y + 0.032, leftWrist.z);
      root.add(shackle);
    }
  }

  return { root, leftWrist, rightWrist, legsGroup, gripBar, skisGroup };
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
  height: number
): Pov3DController {
  const isSoftwareGl = detectSoftwareWebGL();
  const maxAniso = isSoftwareGl ? 1 : 8;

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
  renderer.toneMappingExposure = ep.environment === 'city' ? 0.78 : 0.96;
  renderer.shadowMap.enabled = !isSoftwareGl;

  const scene = new THREE.Scene();
  const fogHex =
    ep.environment === 'city'
      ? '#B4D1EE'
      : ep.environment === 'ocean'
        ? '#7AC5E4'
        : ep.palette.skyHorizon;
  scene.fog = new THREE.FogExp2(
    new THREE.Color(fogHex),
    ep.environment === 'neon'
      ? 0.0038
      : ep.environment === 'city'
        ? 0.00072
        : 0.00115
  );

  const camera = new THREE.PerspectiveCamera(84, width / height, 0.08, 4600);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  const textures: THREE.Texture[] = [];
  const registerTex = (t: THREE.CanvasTexture) => {
    t.anisotropy = Math.min(maxAniso, renderer.capabilities.getMaxAnisotropy());
    textures.push(t);
    return t;
  };

  // Crisp physical blue-gold sky dome / Preetham atmosphere (no blurry JPGs!)
  const atmosphere = setupRealisticAtmosphere(scene, ep);

  // Studio + Sky IBL reflections via PMREMGenerator
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  textures.push(envTex);
  pmrem.dispose();

  // Calibrated crisp 3-point sunlit / skyfill / horizon-rim lighting
  const keyLight = new THREE.DirectionalLight(
    ep.environment === 'city' ? '#FFF1D4' : ep.environment === 'ice' ? '#D6F0FF' : '#FFF7E6',
    ep.environment === 'city' ? 2.05 : ep.environment === 'ice' ? 1.5 : 2.35
  );
  keyLight.position.copy(atmosphere.sunDir).multiplyScalar(420);
  scene.add(keyLight);

  const hemiLight = new THREE.HemisphereLight(
    ep.environment === 'city' ? '#7AB6F5' : ep.palette.skyMid,
    ep.environment === 'city' ? '#4C5A6B' : ep.palette.ground,
    ep.environment === 'city' ? 0.85 : 1.05
  );
  scene.add(hemiLight);

  const rimLight = new THREE.DirectionalLight('#B8DCFF', 0.65);
  rimLight.position.set(-220, 140, -180);
  scene.add(rimLight);

  // Deterministic symplectic Euler-Cromer pendulum physics track (grounded 244m swing arc!)
  const isPendulumScene =
    ep.sceneType === 'swing' || ep.sceneType === 'pendulum' || ep.sceneType === 'bungee';
  const pendulumRodLen =
    ep.day === 1 && ep.sceneType === 'swing'
      ? 294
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
  let gantryGroup: THREE.Group | null = null;
  let movingCarsMesh: THREE.InstancedMesh | null = null;
  const movingCarsMeta: Array<{ x: number; z0: number; dir: number; speed: number; laneY: number }> = [];

  /* --- ENVIRONMENT GEOMETRY --- */
  const env = ep.environment;

  if (env === 'ocean') {
    const seaGeo = new THREE.PlaneGeometry(4200, 4200, 72, 72);
    seaGeo.rotateX(-Math.PI / 2);
    const uTime = { value: 0 };
    animatedWaterUniforms = { uTime };
    const seaMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime,
        uSunDir: { value: atmosphere.sunDir.clone() },
        uDeep: { value: new THREE.Color('#024770') },
        uShallow: { value: new THREE.Color('#0B95B8') },
        uSun: { value: new THREE.Color('#FFF3D1') },
      },
      vertexShader: `
        uniform float uTime;
        varying vec3 vPos;
        varying float vWave;
        void main() {
          vec3 p = position;
          float w1 = sin(p.x * 0.04 + uTime * 1.45) * 1.3;
          float w2 = cos(p.z * 0.032 - uTime * 1.15) * 1.05;
          float w3 = sin((p.x + p.z) * 0.08 + uTime * 2.1) * 0.45;
          p.y += w1 + w2 + w3;
          vWave = w1 + w2 + w3;
          vPos = p;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform vec3 uSun;
        varying vec3 vPos;
        varying float vWave;
        void main() {
          vec3 viewDir = normalize(cameraPosition - vPos);
          vec3 n = normalize(vec3(-vWave * 0.06, 1.0, vWave * 0.05));
          float fres = pow(1.0 - max(dot(viewDir, n), 0.0), 3.4);
          vec3 col = mix(uDeep, uShallow, smoothstep(-1.8, 2.2, vWave) * 0.52 + fres * 0.45);
          vec3 h = normalize(uSunDir + viewDir);
          float spec = pow(max(dot(n, h), 0.0), 96.0);
          col += uSun * spec * 1.35;
          float foam = smoothstep(1.9, 2.65, vWave) * 0.45;
          col = mix(col, vec3(0.95, 0.98, 1.0), foam);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const sea = new THREE.Mesh(seaGeo, seaMat);
    sea.position.y = -32;
    scene.add(sea);

    // Smooth organic volcanic islands blending cleanly into the ocean (no flat facets or sharp rings!)
    const rockMat = new THREE.MeshStandardMaterial({
      color: '#1F5136',
      roughness: 0.9,
      metalness: 0.04,
      flatShading: false,
    });
    const cliffMat = new THREE.MeshStandardMaterial({
      color: '#3B4E5E',
      roughness: 0.92,
      flatShading: false,
    });
    const reefMat = new THREE.MeshBasicMaterial({
      color: '#0891B2',
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2 + 0.35;
      const dist = 520 + seeded(i * 19 + ep.day) * 560;
      const rx = 70 + seeded(i * 11) * 95;
      const rz = 55 + seeded(i * 17) * 80;
      const hIsl = 32 + seeded(i * 23) * 68;
      const isl = new THREE.Group();

      // Organic craggy headland dome deformed with multi-freq deterministic noise
      const geo = new THREE.SphereGeometry(1, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.56);
      const pos = geo.attributes.position;
      for (let v = 0; v < pos.count; v++) {
        const vx = pos.getX(v);
        const vy = pos.getY(v);
        const vz = pos.getZ(v);
        const ridge =
          0.74 +
          0.26 * Math.sin(vx * 3.8 + i * 2.1) * Math.cos(vz * 3.2 - i) +
          0.14 * Math.sin(vx * 7.5 + vz * 6.2);
        pos.setXYZ(v, vx * rx * ridge, Math.max(0, vy) * hIsl * (0.68 + ridge * 0.44), vz * rz * ridge);
      }
      geo.computeVertexNormals();
      const dome = new THREE.Mesh(geo, i % 3 === 0 ? cliffMat : rockMat);
      dome.position.y = -32.2;

      const reef = new THREE.Mesh(new THREE.CircleGeometry(Math.max(rx, rz) * 1.48, 28), reefMat);
      reef.rotation.x = -Math.PI / 2;
      reef.position.y = -31.6;
      isl.add(reef, dome);
      isl.position.set(Math.cos(ang) * dist, 0, Math.sin(ang) * dist - 260);
      scene.add(isl);
    }
  } else if (env === 'city' || env === 'shaft') {
    // 100% crisp real-time procedural 3D downtown (ZERO pasted photo JPGs!)
    const streetTex = registerTex(makeCityStreetTexture());
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(3800, 3800),
      new THREE.MeshStandardMaterial({
        map: streetTex,
        roughness: 0.86,
        metalness: 0.08,
      })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -40;
    scene.add(ground);

    // Crisp 3D Central Park Plaza spanning the full 920m sightline under the swing arc!
    if (env === 'city') {
      const grassTex = registerTex(makeParkGrassTexture());
      const stoneTex = registerTex(makeStoneWalkwayTexture());

      const lawn = new THREE.Mesh(
        new THREE.BoxGeometry(88, 0.35, 920),
        new THREE.MeshStandardMaterial({
          map: grassTex,
          roughness: 0.92,
          metalness: 0.0,
        })
      );
      lawn.position.set(0, -39.82, 0);
      scene.add(lawn);

      const walkPath = new THREE.Mesh(
        new THREE.BoxGeometry(11.5, 0.44, 920),
        new THREE.MeshStandardMaterial({
          map: stoneTex,
          roughness: 0.86,
          metalness: 0.0,
        })
      );
      walkPath.position.set(0, -39.77, 0);
      scene.add(walkPath);

      // Grand circular fountain plaza right at center under the swing gantry!
      const plazaRing = new THREE.Mesh(
        new THREE.CylinderGeometry(24, 24, 0.48, 32),
        new THREE.MeshStandardMaterial({ color: '#D8D2C5', roughness: 0.84 })
      );
      plazaRing.position.set(0, -39.76, 0);
      scene.add(plazaRing);
      const basinWall = new THREE.Mesh(
        new THREE.TorusGeometry(11.5, 0.85, 8, 32),
        new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.55 })
      );
      basinWall.rotation.x = Math.PI / 2;
      basinWall.position.set(0, -39.05, 0);
      scene.add(basinWall);
      const fountainWater = new THREE.Mesh(
        new THREE.CircleGeometry(11.2, 32),
        new THREE.MeshStandardMaterial({
          color: '#38BDF8',
          roughness: 0.08,
          metalness: 0.35,
        })
      );
      fountainWater.rotation.x = -Math.PI / 2;
      fountainWater.position.set(0, -39.25, 0);
      scene.add(fountainWater);

      // Curb sidewalks flanking the wide park avenues
      const curbMat = new THREE.MeshStandardMaterial({ color: '#B8C0CA', roughness: 0.8 });
      for (const sx of [-48, 48]) {
        const curb = new THREE.Mesh(new THREE.BoxGeometry(8, 0.52, 940), curbMat);
        curb.position.set(sx, -39.74, 0);
        scene.add(curb);
      }

      // Lush multi-lobe 3D park trees lining BOTH sides of the full 920m corridor!
      const trunkGeo = new THREE.CylinderGeometry(0.45, 0.72, 5.8, 7);
      const trunkMat = new THREE.MeshStandardMaterial({ color: '#634838', roughness: 0.94 });
      const crownGeo = new THREE.IcosahedronGeometry(3.7, 1);
      const crownMat = new THREE.MeshStandardMaterial({
        color: '#FFFFFF',
        roughness: 0.94,
        metalness: 0.0,
        flatShading: false,
      });
      const treeCoords: Array<[number, number, number]> = [];
      for (let tz = -420; tz <= 420; tz += 26) {
        if (Math.abs(tz) < 30) continue; // Keep central fountain plaza open
        for (const side of [-1, 1]) {
          treeCoords.push([
            side * (16 + seeded(tz * 7 + side) * 20),
            tz + (seeded(tz * 11 + side) - 0.5) * 6,
            0.95 + seeded(tz * 3 + side * 5) * 0.65,
          ]);
        }
      }
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCoords.length);
      const crowns = new THREE.InstancedMesh(crownGeo, crownMat, treeCoords.length * 3);
      let cIdx = 0;
      for (let i = 0; i < treeCoords.length; i++) {
        const [tx, tz, sc] = treeCoords[i];
        _dummy.position.set(tx, -40 + 2.9 * sc, tz);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.setScalar(sc);
        _dummy.updateMatrix();
        trunks.setMatrixAt(i, _dummy.matrix);

        const lobeOffsets: Array<[number, number, number, number]> = [
          [0, 7.6 * sc, 0, sc * 1.32],
          [sc * 2.1, 6.2 * sc, sc * 1.2, sc * 0.94],
          [-sc * 1.9, 6.4 * sc, -sc * 1.1, sc * 0.9],
        ];
        for (let l = 0; l < 3; l++) {
          const [ox, oy, oz, os] = lobeOffsets[l];
          _dummy.position.set(tx + ox, -40 + oy, tz + oz);
          _dummy.scale.set(os * 1.1, os * 0.88, os * 1.05);
          _dummy.updateMatrix();
          crowns.setMatrixAt(cIdx, _dummy.matrix);
          _color.setHSL(
            0.30 + seeded(i * 13 + l * 7) * 0.055,
            0.58,
            0.13 + l * 0.025 + seeded(i * 7 + l) * 0.075
          );
          crowns.setColorAt(cIdx, _color);
          cIdx++;
        }
      }
      trunks.instanceMatrix.needsUpdate = true;
      crowns.instanceMatrix.needsUpdate = true;
      if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
      trunks.computeBoundingSphere();
      crowns.computeBoundingSphere();
      scene.add(trunks, crowns);

      // Crisp moving 3D cars cruising on the wide avenues outside the park!
      const carGeo = new THREE.BoxGeometry(2.2, 1.45, 4.6);
      const carMat = new THREE.MeshStandardMaterial({ roughness: 0.28, metalness: 0.55 });
      const carCount = 60;
      movingCarsMesh = new THREE.InstancedMesh(carGeo, carMat, carCount);
      const carColors = ['#F8FAFC', '#334155', '#DC2626', '#2563EB', '#F59E0B', '#0F172A', '#94A3B8'];
      for (let i = 0; i < carCount; i++) {
        const laneX = [-58, -53, 53, 58][i % 4];
        const dir = laneX > 0 ? -1 : 1;
        movingCarsMeta.push({
          x: laneX,
          z0: -440 + seeded(i * 19) * 880,
          dir,
          speed: 14 + seeded(i * 23) * 18,
          laneY: -39.0,
        });
        _color.set(carColors[i % carColors.length]);
        movingCarsMesh.setColorAt(i, _color);
      }
      if (movingCarsMesh.instanceColor) movingCarsMesh.instanceColor.needsUpdate = true;
      scene.add(movingCarsMesh);

      // Sleek white pedestrian crosswalk stripes along the avenues
      const stripeGeo = new THREE.BoxGeometry(1.1, 0.08, 3.8);
      const stripeMat = new THREE.MeshBasicMaterial({ color: '#F8FAFC' });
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
    }

    // 3 crisp sunlit daytime architectural curtain-wall & limestone skyscraper materials!
    const facadeCool = makeSkyscraperFacadeMaps('glass_blue');
    const facadeWarm = makeSkyscraperFacadeMaps('limestone_warm');
    const facadeDark = makeSkyscraperFacadeMaps('steel_silver');
    for (const f of [facadeCool, facadeWarm, facadeDark]) {
      registerTex(f.map);
      registerTex(f.emissiveMap);
      registerTex(f.roughnessMap);
    }

    const roofMat = new THREE.MeshStandardMaterial({
      color: '#64748B',
      roughness: 0.78,
      metalness: 0.2,
    });
    const facadeMats = [
      new THREE.MeshStandardMaterial({
        map: facadeCool.map,
        emissiveMap: facadeCool.emissiveMap,
        roughnessMap: facadeCool.roughnessMap,
        color: '#DDEEFF',
        emissive: new THREE.Color('#000000'),
        emissiveIntensity: 0.0,
        roughness: 0.24,
        metalness: 0.45,
      }),
      new THREE.MeshStandardMaterial({
        map: facadeWarm.map,
        emissiveMap: facadeWarm.emissiveMap,
        roughnessMap: facadeWarm.roughnessMap,
        color: '#EFE3CE',
        emissive: new THREE.Color('#000000'),
        emissiveIntensity: 0.0,
        roughness: 0.56,
        metalness: 0.12,
      }),
      new THREE.MeshStandardMaterial({
        map: facadeDark.map,
        emissiveMap: facadeDark.emissiveMap,
        roughnessMap: facadeDark.roughnessMap,
        color: '#C7D3E1',
        emissive: new THREE.Color('#000000'),
        emissiveIntensity: 0.0,
        roughness: 0.28,
        metalness: 0.55,
      }),
    ];

    const bGeo = new THREE.BoxGeometry(1, 1, 1);
    const beaconGeo = new THREE.SphereGeometry(1.1, 8, 8);
    const beaconMat = new THREE.MeshBasicMaterial({ color: '#FF3030' });
    const hvacGeo = new THREE.BoxGeometry(1, 1, 1);
    const hvacMat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.76, metalness: 0.35 });
    const spireGeo = new THREE.CylinderGeometry(0.14, 0.42, 1, 6);
    const spireMat = new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.26, metalness: 0.9 });

    const groupBuckets: Array<Array<{ bx: number; bz: number; bw: number; bh: number; bd: number }>> =
      facadeMats.map(() => []);
    const allTowers: Array<{ bx: number; bz: number; bw: number; bh: number; bd: number; hh: number }> = [];
    const setbackRows: Array<{ bx: number; bz: number; bw: number; by: number; bh: number; bd: number }> = [];
    const spireRows: Array<{ bx: number; bz: number; by: number; sh: number }> = [];

    let idx = 0;
    for (let gx = -9; gx <= 9; gx++) {
      for (let gz = -9; gz <= 9; gz++) {
        if (idx >= 300) break;
        // Wide open central boulevard & park corridor along Z so zero skyscrapers stand on the lawn!
        if (Math.abs(gx) <= 1 && Math.abs(gz) <= 5) continue;
        if (gx === 0 && Math.abs(gz) <= 7) continue;
        if (Math.abs(gx) <= 2 && Math.abs(gz) <= 2) continue;

        const bw = 22 + seeded(idx * 17 + ep.day) * 26;
        const bd = 22 + seeded(idx * 23 + ep.day) * 26;
        const distCenter = Math.hypot(gx, gz);
        const bh =
          (75 + seeded(idx * 41 + ep.day) * 245) *
          clamp(1.26 - distCenter * 0.04, 0.4, 1.38);
        const bx = gx * 66 + (seeded(idx * 7) - 0.5) * 10;
        const bz = gz * 66 + (seeded(idx * 13) - 0.5) * 10;
        const hh = 5 + seeded(idx * 29) * 10;

        groupBuckets[idx % facadeMats.length].push({ bx, bz, bw, bh, bd });
        allTowers.push({ bx, bz, bw, bh, bd, hh });

        if (bh > 165) {
          const sw = bw * 0.66;
          const sd = bd * 0.66;
          const sh = 24 + seeded(idx * 53) * 30;
          setbackRows.push({ bx, bz, bw: sw, by: -40 + bh + sh * 0.5, bh: sh, bd: sd });
          if (bh > 215 && spireRows.length < 24) {
            const antH = 28 + seeded(idx * 61) * 42;
            spireRows.push({ bx, bz, by: -40 + bh + sh + antH * 0.5, sh: antH });
          }
        }

        if (bh > 155 && beaconMeshes.length < 30) {
          const topH = bh > 165 ? bh + 28 : bh + hh;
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
        _color.setHSL(0.56 + seeded(i * 5 + g * 13) * 0.1, 0.08, 0.88 + seeded(i * 9) * 0.12);
        mesh.setColorAt(i, _color);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      scene.add(mesh);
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

    if (setbackRows.length > 0) {
      const setMat = facadeMats[0];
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
      color: env === 'ice' ? '#0C6F9E' : env === 'canyon' ? '#8A3014' : '#475569',
      roughness: env === 'ice' ? 0.32 : 0.88,
      flatShading: true,
    });
    const capMat = new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.78 });
    for (let i = 0; i < 48; i++) {
      const ang = (i / 48) * Math.PI * 2;
      const dist = 260 + seeded(i * 19 + ep.day) * 480;
      const hM = 115 + seeded(i * 31 + ep.day) * 245;
      const rM = 72 + seeded(i * 13) * 98;
      const px = Math.cos(ang) * dist;
      const pz = Math.sin(ang) * dist - 220;
      if (Math.abs(px) < 110 && pz < 50 && pz > -650) continue;
      const peak = new THREE.Mesh(new THREE.ConeGeometry(rM, hM, 7), mMat);
      peak.position.set(px, -48 + hM * 0.5, pz);
      scene.add(peak);
      if (env !== 'canyon') {
        const cap = new THREE.Mesh(new THREE.ConeGeometry(rM * 0.34, hM * 0.32, 7), capMat);
        cap.position.set(px, peak.position.y + hM * 0.34, pz);
        scene.add(cap);
      }
    }
  } else if (env === 'park') {
    const meadow = new THREE.Mesh(
      new THREE.PlaneGeometry(3600, 3600),
      new THREE.MeshStandardMaterial({ color: '#1E5B2E', roughness: 0.94 })
    );
    meadow.rotation.x = -Math.PI / 2;
    meadow.position.y = -40;
    scene.add(meadow);
    const tGeo = new THREE.ConeGeometry(5.5, 19, 8);
    const tMat = new THREE.MeshStandardMaterial({ color: '#144424', roughness: 0.9 });
    const trees = new THREE.InstancedMesh(tGeo, tMat, 160);
    for (let i = 0; i < 160; i++) {
      const ang = seeded(i * 13) * Math.PI * 2;
      const r = 36 + seeded(i * 7) * 340;
      _dummy.position.set(Math.cos(ang) * r, -30.5, Math.sin(ang) * r);
      _dummy.scale.setScalar(0.75 + seeded(i * 17) * 1.35);
      _dummy.updateMatrix();
      trees.setMatrixAt(i, _dummy.matrix);
    }
    trees.instanceMatrix.needsUpdate = true;
    trees.computeBoundingSphere();
    scene.add(trees);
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
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 44; i++) {
      const t = i / 44;
      const x = Math.sin(t * Math.PI * 3.0) * 15 * (1 - t * 0.45);
      const y = 265 - Math.pow(t, 1.52) * 292;
      const z = -t * 540;
      pts.push(new THREE.Vector3(x, y, z));
    }
    trackCurve = new THREE.CatmullRomCurve3(pts);
    const uGeo = createUChannelGeometry(trackCurve, 200, 4.4, 18);
    const uTime = { value: 0 };
    animatedWaterUniforms = { uTime };
    const slideMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime,
        uBase: { value: new THREE.Color(ep.palette.trackPrimary) },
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
        uniform float uTime; uniform vec3 uBase; uniform vec3 uFoam;
        varying vec2 vUv; varying vec3 vNormal; varying vec3 vViewPos;
        void main() {
          // Fiberglass segment joint seam every ~1/32 of flume!
          float seam = smoothstep(0.95, 0.99, fract(vUv.x));
          // Flowing sunlit caustic water stream down center floor
          float flow = fract(vUv.x * 1.6 - uTime * 4.2);
          float caustic = sin(vUv.y * 22.0 + uTime * 7.5 + vUv.x * 4.0) * 0.5 + 0.5;
          float centerWater = 1.0 - smoothstep(0.08, 0.42, abs(vUv.y - 0.5));
          float edgeLip = smoothstep(0.41, 0.49, abs(vUv.y - 0.5));
          float streak = smoothstep(0.86, 0.98, flow) * centerWater * 0.55;
          vec3 col = mix(uBase, uFoam, centerWater * caustic * 0.24 + streak + edgeLip * 0.32);
          // Subtle darker bolted fiberglass joint ring
          col = mix(col, col * 0.62, seam * 0.65);
          // Glossy wet Fresnel specular reflection
          vec3 viewDir = normalize(vViewPos);
          float spec = pow(max(dot(normalize(vNormal), normalize(vec3(0.2, 0.85, 0.45) + viewDir)), 0.0), 32.0);
          gl_FragColor = vec4(col + spec * 0.36, 1.0);
        }
      `,
    });
    scene.add(new THREE.Mesh(uGeo, slideMat));

    const archMat = new THREE.MeshPhysicalMaterial({
      color: ep.palette.accent,
      roughness: 0.22,
      metalness: 0.48,
      clearcoat: 0.75,
    });
    const pillarMat = new THREE.MeshStandardMaterial({
      color: '#94A3B8',
      roughness: 0.42,
      metalness: 0.72,
    });
    for (let i = 1; i < 14; i++) {
      const t = i / 14;
      const p = trackCurve.getPointAt(t);
      const tan = trackCurve.getTangentAt(t);
      const arch = new THREE.Mesh(new THREE.TorusGeometry(4.75, 0.34, 10, 24, Math.PI), archMat);
      arch.up.set(0, 1, 0);
      arch.position.set(p.x, p.y - 0.05, p.z);
      arch.lookAt(_v1.copy(p).add(tan));
      scene.add(arch);

      const hPil = Math.max(10, p.y + 34);
      const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.88, hPil, 10), pillarMat);
      pil.position.set(p.x, p.y - hPil * 0.5 - 6.8, p.z);
      scene.add(pil);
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
    for (const px of [-3.6, 3.6]) {
      const sheave = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 1.4, 16), pulleyMat);
      sheave.rotation.z = Math.PI / 2;
      sheave.position.set(px, pivotWorld.y, pivotWorld.z);
      gantryGroup.add(sheave);
    }
    scene.add(gantryGroup);

    // Two taut, razor-thin gunmetal braided steel wire ropes (0.85cm radius)
    // Attached inside camera frame so they ALWAYS rise cleanly upward from both gloved hands into the sky!
    const cableGeo = new THREE.CylinderGeometry(0.0085, 0.0085, 1, 8);
    const cableMat = new THREE.MeshStandardMaterial({
      color: '#283548',
      roughness: 0.32,
      metalness: 0.88,
    });
    for (let i = 0; i < 2; i++) {
      const c = new THREE.Mesh(cableGeo, cableMat);
      camera.add(c);
      cableMeshes.push(c);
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
      roughness: 0.25,
      metalness: 0.82,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: '#E2E8F0',
      roughness: 0.3,
      metalness: 0.88,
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
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(16, 1.2, 12, 36),
      new THREE.MeshStandardMaterial({ color: ep.palette.trackSecondary, roughness: 0.38 })
    );
    ring.rotation.x = Math.PI / 2;
    const mat = new THREE.Mesh(
      new THREE.CircleGeometry(15.2, 36),
      new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.92 })
    );
    mat.rotation.x = -Math.PI / 2;
    grp.add(ring, mat);
    grp.position.y = -38.5;
    scene.add(grp);
  } else if (ep.sceneType === 'drop') {
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 0.65, 22),
      new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.62 })
    );
    board.position.set(0, 180, -4);
    scene.add(board);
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
    const ramp = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 420),
      new THREE.MeshStandardMaterial({ color: '#F1F5F9', roughness: 0.35 })
    );
    ramp.rotation.x = -Math.PI * 0.28;
    ramp.position.set(0, 65, -140);
    scene.add(ramp);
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

  // Subtle warm bounce light on the camera rig so gloved hands & sneakers never crush to black
  if (ep.day === 1) {
    const handFill = new THREE.PointLight('#FFE2BD', 1.35, 3.2);
    handFill.position.set(0.15, 0.35, -0.15);
    camera.add(handFill);
  }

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

    const flashAlpha = Math.max(state.stageFlash * 0.16, dopamine.punch * 0.1);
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

    // Minimal clean speedlines ONLY during final high-speed drop (keeps entire climb razor sharp!)
    if (state.phase === 'drop') {
      hudCtx.save();
      hudCtx.strokeStyle = 'rgba(255,255,255,0.22)';
      for (let i = 0; i < 16; i++) {
        const ang = (i / 16) * Math.PI * 2;
        const r1 = 230 + seeded(i * 19 + Math.floor(state.timeSec * 16)) * 120;
        const r2 = r1 + 170;
        hudCtx.lineWidth = 1.6;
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

    const isDangerPhase = state.phase === 'countdown' || state.phase === 'drop';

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

    // Hook / Escalation Headline
    if (state.activeOverlay && state.overlayOpacity > 0.01) {
      hudCtx.save();
      hudCtx.globalAlpha = state.overlayOpacity;
      hudCtx.font = '900 36px "Noto Sans", "DejaVu Sans", sans-serif';
      hudCtx.textAlign = 'center';
      hudCtx.lineJoin = 'round';
      hudCtx.strokeStyle = 'rgba(9,13,22,0.94)';
      hudCtx.lineWidth = 11;
      hudCtx.strokeText(state.activeOverlay, w / 2, 276, w - 72);
      hudCtx.fillStyle =
        state.phase === 'drop' || state.phase === 'payoff' ? '#FDE047' : '#FFFFFF';
      hudCtx.fillText(state.activeOverlay, w / 2, 276, w - 72);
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

    // Animate moving 3D cars cruising smoothly along BOTH downtown avenues!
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
      }
      movingCarsMesh.instanceMatrix.needsUpdate = true;
    }

    // Blink red aviation beacons on skyscraper spires & swing gantry
    for (let i = 0; i < beaconMeshes.length; i++) {
      beaconMeshes[i].visible = Math.sin(state.timeSec * 3.1 + i * 0.7) > 0.35;
    }

    // Clean, razor-sharp GoPro Chesty SuperView FOV (no distorted fish-eye smear!)
    camera.fov = clamp(82 + state.intensity * 10 + dopamine.punch * 2.2, 80, 96);
    camera.updateProjectionMatrix();

    // Subtle natural chest-mount stabilization shake
    const shakeX = Math.sin(state.timeSec * 32) * state.cameraShake * 0.03;
    const shakeY = Math.cos(state.timeSec * 28) * state.cameraShake * 0.025;

    if (trackCurve) {
      const u = clamp((state.timeSec / ep.durationSec) * 0.94, 0, 0.94);
      trackCurve.getPointAt(u, _v1);
      trackCurve.getPointAt(Math.min(0.99, u + 0.045), _v2);
      trackCurve.getPointAt(Math.min(0.995, u + 0.085), _v3);
      camera.position.set(_v1.x + shakeX, _v1.y + 1.85 + shakeY, _v1.z);
      camera.lookAt(_v2.x, _v2.y - 0.85, _v2.z);
      const bank = clamp((_v3.x - _v2.x) * 0.032, -0.09, 0.09);
      camera.rotation.z += bank;
    } else if (pendulumTrack && isPendulumScene) {
      // REAL grounded single-POV Euler-Cromer pendulum arc starting 6m above the park plaza!
      const pSample = samplePendulumAt(pendulumTrack, state.timeSec);
      const theta = pSample.theta;
      const omega = pSample.omega;

      // Grounded clearance: when theta=0, bobY = -34m (only 6m above park lawn at -40m!)
      // Always stay cleanly BELOW pivotWorld.y so BOTH steel wire ropes pull tautly UPWARD!
      const bobX = Math.sin(state.timeSec * 0.25) * 0.9 + shakeX;
      const rawBobY =
        ep.sceneType === 'bungee'
          ? lerp(pivotWorld.y - 6, -12, state.intensity) + shakeY
          : pivotWorld.y - Math.cos(theta) * pendulumRodLen + shakeY;
      const bobY = clamp(rawBobY, -34, pivotWorld.y - 28);
      const bobZ =
        ep.sceneType === 'bungee'
          ? 0
          : Math.sin(theta) * (ep.day === 1 ? Math.min(265, pendulumRodLen * 0.9) : pendulumRodLen);

      camera.position.set(bobX, bobY, bobZ);

      // Authentic GoPro Chesty tilt: look forward along park/skyline at bottom, tilt downward over skyscrapers at peaks!
      const heightRatio = clamp((bobY + 34) / 245, 0, 1);
      const pitch =
        state.phase === 'countdown'
          ? -0.78
          : state.phase === 'drop'
            ? -0.96
            : lerp(-0.12, -0.60, heightRatio) - Math.sin(theta) * 0.08;
      const yaw = Math.sin(state.timeSec * 0.35) * 0.04;
      const rollLag = -omega * 0.032;
      camera.rotation.set(pitch, yaw, rollLag);
      camera.updateMatrixWorld();

      // Razor-thin braided steel wire ropes rising cleanly UP & slightly INWARD from D-ring shackles
      // (dynamic sway reflects real pendulum tension — NEVER pierces backward through sleeves!)
      if (cableMeshes.length === 2) {
        const hands = [rig.leftWrist, rig.rightWrist];
        const swayX = -omega * 0.055;
        const swayZ = clamp(theta * 0.08, -0.09, 0.09);
        for (let i = 0; i < 2; i++) {
          const side = i === 0 ? -1 : 1;
          _v1.set(hands[i].x, hands[i].y + 0.032, hands[i].z);
          _v2.set(side * 0.085 + swayX, 1.32, -0.52 + swayZ);
          _v3.subVectors(_v2, _v1);
          const len = Math.max(0.1, _v3.length());
          cableMeshes[i].position.copy(_v1).addScaledVector(_v3, 0.5);
          cableMeshes[i].scale.set(1, len, 1);
          cableMeshes[i].quaternion.setFromUnitVectors(_up, _v3.normalize());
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
      const y = -32 + state.intensity * 185;
      camera.position.set(shakeX, y, 2.5);
      camera.rotation.set(-0.55 - state.intensity * 0.68, Math.sin(state.timeSec * 0.5) * 0.25, 0);
    } else if (ep.sceneType === 'drop') {
      const edgeZ = state.phase === 'drop' ? -18 : -11.5;
      const y =
        state.phase === 'drop'
          ? lerp(182, -24, (state.progress - 0.895) / 0.065)
          : 183 + shakeY;
      camera.position.set(shakeX, y, edgeZ);
      camera.rotation.set(state.phase === 'drop' ? -1.42 : -0.62 - state.intensity * 0.45, 0, 0);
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
          : ep.sceneType === 'ski'
            ? 115 - state.intensity * 65
            : 58 - state.intensity * 12;
      camera.position.set(Math.sin(state.timeSec * 1.4) * 0.9 + shakeX, y + shakeY, z);
      camera.rotation.set(
        ep.sceneType === 'escalator' ? 0.18 - state.intensity * 0.5 : -0.35 - state.intensity * 0.35,
        Math.sin(state.timeSec * 0.6) * 0.08,
        Math.sin(state.timeSec * 1.8) * (ep.sceneType === 'bridge' ? 0.1 : 0.03)
      );
    }

    // Subtle natural breathing & leg inertia on POV rig
    rig.root.position.y = Math.sin(state.timeSec * 3.8) * 0.008;
    rig.legsGroup.rotation.x = pendulumTrack
      ? -samplePendulumAt(pendulumTrack, state.timeSec).omega * 0.14
      : Math.sin(state.timeSec * 3.2) * 0.09;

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
