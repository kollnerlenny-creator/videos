import { spawn } from 'child_process';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { build } from 'esbuild';
import { JANUARY_EPISODES_1_14 } from '../src/data/januaryEpisodes.ts';
import { renderEpisodeWavBytes } from '../src/utils/audioSynth.ts';

const require = createRequire(import.meta.url);
const playwrightCorePath = '/usr/local/share/bun-global/node_modules/playwright-core';
const { chromium } = require(playwrightCorePath);

const OUT_DIR = path.resolve('public/videos/january');
const RENDER_WIDTH = Number(process.env.RENDER_WIDTH ?? 540);
const RENDER_HEIGHT = Number(process.env.RENDER_HEIGHT ?? 960);
const OUT_WIDTH = 720;
const OUT_HEIGHT = 1280;
const CAPTURE_FPS = Number(process.env.CAPTURE_FPS ?? 12);
const BATCH_SIZE = Number(process.env.BATCH_SIZE ?? 6);
const JPEG_QUALITY = 0.9;
const POSTERS_ONLY = process.env.POSTERS_ONLY === '1';
const DIRECTOR_SHOTS = process.env.DIRECTOR_SHOTS === '1';

// Optional filter via CLI arg: e.g. "1,2" or "all"
const argDays = process.argv[2] ?? 'all';
const selectedEpisodes =
  argDays === 'all'
    ? JANUARY_EPISODES_1_14
    : JANUARY_EPISODES_1_14.filter((ep) =>
        argDays
          .split(',')
          .map((n) => Number(n.trim()))
          .includes(ep.day)
      );

async function run() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vd-3d-render-'));
  const bundlePath = path.join(tmpDir, 'renderer3d.js');

  console.log(
    `Bundling Three.js 3D POV renderer (${RENDER_WIDTH}x${RENDER_HEIGHT}@${CAPTURE_FPS}fps -> ${OUT_WIDTH}x${OUT_HEIGHT}@30fps) for ${selectedEpisodes.length} episode(s)...`
  );
  await build({
    stdin: {
      contents: `
        import { createPov3DController } from './src/utils/pov3dEngine.ts';
        import { JANUARY_EPISODES_1_14 } from './src/data/januaryEpisodes.ts';
        window.__createPov3DController = createPov3DController;
        window.__episodes = JANUARY_EPISODES_1_14;
      `,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    outfile: bundlePath,
  });

  const bundleCode = fs.readFileSync(bundlePath, 'utf-8');
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
    ],
  });

  try {
    const page = await browser.newPage({
      viewport: { width: RENDER_WIDTH, height: RENDER_HEIGHT },
    });
    page.on('console', (msg: { type: () => string; text: () => string }) => {
      if (msg.type() === 'error') console.error('[browser error]', msg.text());
    });
    page.on('pageerror', (err: Error) => {
      console.error('[pageerror]', err.message);
    });

    await page.setContent(`
      <!doctype html>
      <html>
        <head><meta charset="utf-8"><style>body{margin:0;background:#000;overflow:hidden}</style></head>
        <body>
          <canvas id="gl" width="${RENDER_WIDTH}" height="${RENDER_HEIGHT}"></canvas>
          <canvas id="hud" width="${RENDER_WIDTH}" height="${RENDER_HEIGHT}" style="position:fixed;inset:0"></canvas>
          <canvas id="comp" width="${RENDER_WIDTH}" height="${RENDER_HEIGHT}" style="display:none"></canvas>
        </body>
      </html>
    `);
    await page.addScriptTag({ content: bundleCode });

    for (const ep of selectedEpisodes) {
      const start = Date.now();
      const tag = `tag-${String(ep.day).padStart(2, '0')}`;
      const wavPath = path.join(tmpDir, `${tag}.wav`);
      const mp4Path = path.join(OUT_DIR, `${tag}.mp4`);
      const posterPath = path.join(OUT_DIR, `${tag}.jpg`);

      // 1. Synthesize deterministic v2 stereo reverb 44.1kHz WAV (64s)
      if (!POSTERS_ONLY) {
        const wavBytes = renderEpisodeWavBytes(ep, 44100);
        fs.writeFileSync(wavPath, wavBytes);
      }

      // 2. Initialize pure-3D Three.js WebGL scene for this episode
      const initOk: boolean = await page.evaluate(
        ({ day, w, h }: { day: number; w: number; h: number }) => {
          const win = window as unknown as {
            __ctrl?: { renderAt: (t: number) => void; dispose: () => void };
            __episodes: Array<{ day: number }>;
            __createPov3DController: (
              gl: HTMLCanvasElement,
              hud: HTMLCanvasElement,
              ep: unknown,
              w: number,
              h: number
            ) => { renderAt: (t: number) => void; dispose: () => void };
          };
          win.__ctrl?.dispose();
          const epObj = win.__episodes.find((e) => e.day === day);
          if (!epObj) return false;
          const glCanvas = document.getElementById('gl') as HTMLCanvasElement;
          const hudCanvas = document.getElementById('hud') as HTMLCanvasElement;
          win.__ctrl = win.__createPov3DController(glCanvas, hudCanvas, epObj, w, h);
          return true;
        },
        { day: ep.day, w: RENDER_WIDTH, h: RENDER_HEIGHT }
      );
      if (!initOk) throw new Error(`Could not init 3D controller for ${tag}`);

      // Optional single-POV progression QA snapshot dump for visual sharpness & cable check
      if (DIRECTOR_SHOTS) {
        const qaDir = path.resolve('.qa');
        fs.mkdirSync(qaDir, { recursive: true });
        const shots = [
          { name: '01_start_low_park', t: 2.5 },
          { name: '02_climbing_mid', t: 16.0 },
          { name: '03_skyline_high', t: 38.0 },
          { name: '04_countdown_apex', t: 54.5 },
          { name: '05_fast_drop', t: 59.0 },
        ];
        const tSnap0 = Date.now();
        for (const s of shots) {
          const b64: string = await page.evaluate(
            ({ t, w, h, q }: { t: number; w: number; h: number; q: number }) => {
              const win = window as unknown as {
                __ctrl: { renderAt: (t: number) => void };
              };
              const glCanvas = document.getElementById('gl') as HTMLCanvasElement;
              const hudCanvas = document.getElementById('hud') as HTMLCanvasElement;
              const comp = document.getElementById('comp') as HTMLCanvasElement;
              const ctx = comp.getContext('2d')!;
              win.__ctrl.renderAt(t);
              ctx.clearRect(0, 0, w, h);
              ctx.drawImage(glCanvas, 0, 0, w, h);
              ctx.drawImage(hudCanvas, 0, 0, w, h);
              return comp.toDataURL('image/jpeg', q).split(',')[1];
            },
            { t: s.t, w: RENDER_WIDTH, h: RENDER_HEIGHT, q: 0.92 }
          );
          fs.writeFileSync(path.join(qaDir, `${s.name}.jpg`), Buffer.from(b64, 'base64'));
        }
        const totalSnapSec = (Date.now() - tSnap0) / 1000;
        console.log(
          `Captured ${shots.length} single-POV QA shots for ${tag} at ${RENDER_WIDTH}x${RENDER_HEIGHT} in ${totalSnapSec.toFixed(2)}s (${(totalSnapSec / shots.length).toFixed(2)}s/frame)`
        );
        continue;
      }

      // 3. Save crisp dramatic high-altitude single-POV poster frame
      const posterTime = ep.durationSec * 0.64;
      const posterB64: string = await page.evaluate(
        ({ t, w, h, q }: { t: number; w: number; h: number; q: number }) => {
          const win = window as unknown as {
            __ctrl: { renderAt: (t: number) => void };
          };
          const glCanvas = document.getElementById('gl') as HTMLCanvasElement;
          const hudCanvas = document.getElementById('hud') as HTMLCanvasElement;
          const comp = document.getElementById('comp') as HTMLCanvasElement;
          const ctx = comp.getContext('2d')!;
          win.__ctrl.renderAt(t);
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(glCanvas, 0, 0, w, h);
          ctx.drawImage(hudCanvas, 0, 0, w, h);
          return comp.toDataURL('image/jpeg', q).split(',')[1];
        },
        { t: posterTime, w: RENDER_WIDTH, h: RENDER_HEIGHT, q: 0.9 }
      );
      fs.writeFileSync(posterPath, Buffer.from(posterB64, 'base64'));
      if (POSTERS_ONLY) {
        console.log(`Poster ${tag}.jpg captured in ${((Date.now() - start) / 1000).toFixed(1)}s`);
        continue;
      }

      // 4. Pipe composited 3D+HUD JPEG frames directly into ffmpeg -> 720x1280 30fps H.264/AAC MP4
      const totalFrames = Math.round(ep.durationSec * CAPTURE_FPS);
      const ffmpeg = spawn(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-f',
          'image2pipe',
          '-framerate',
          String(CAPTURE_FPS),
          '-c:v',
          'mjpeg',
          '-i',
          '-',
          '-i',
          wavPath,
          '-vf',
          `scale=${OUT_WIDTH}:${OUT_HEIGHT}:flags=lanczos`,
          '-vsync',
          'cfr',
          '-r',
          '30',
          '-c:v',
          'libx264',
          '-profile:v',
          'main',
          '-level:v',
          '4.0',
          '-preset',
          'veryfast',
          '-crf',
          '24',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-profile:a',
          'aac_low',
          '-b:a',
          '192k',
          '-ar',
          '48000',
          '-ac',
          '2',
          '-movflags',
          '+faststart',
          '-shortest',
          mp4Path,
        ],
        { stdio: ['pipe', 'ignore', 'pipe'] }
      );

      let stderr = '';
      ffmpeg.stderr.on('data', (d) => {
        stderr += d.toString();
      });

      const donePromise = new Promise<void>((resolve, reject) => {
        ffmpeg.on('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(`ffmpeg exited ${code}: ${stderr}`));
        });
      });

      for (let f = 0; f < totalFrames; f += BATCH_SIZE) {
        const end = Math.min(totalFrames, f + BATCH_SIZE);
        const times: number[] = [];
        for (let k = f; k < end; k++) times.push(k / CAPTURE_FPS);

        const framesB64: string[] = await page.evaluate(
          ({ ts, w, h, q }: { ts: number[]; w: number; h: number; q: number }) => {
            const win = window as unknown as {
              __ctrl: { renderAt: (t: number) => void };
            };
            const glCanvas = document.getElementById('gl') as HTMLCanvasElement;
            const hudCanvas = document.getElementById('hud') as HTMLCanvasElement;
            const comp = document.getElementById('comp') as HTMLCanvasElement;
            const ctx = comp.getContext('2d')!;
            return ts.map((t: number) => {
              win.__ctrl.renderAt(t);
              ctx.clearRect(0, 0, w, h);
              ctx.drawImage(glCanvas, 0, 0, w, h);
              ctx.drawImage(hudCanvas, 0, 0, w, h);
              return comp.toDataURL('image/jpeg', q).split(',')[1];
            });
          },
          { ts: times, w: RENDER_WIDTH, h: RENDER_HEIGHT, q: JPEG_QUALITY }
        );
        for (const b64 of framesB64) {
          const buf = Buffer.from(b64, 'base64');
          if (!ffmpeg.stdin.write(buf)) {
            await new Promise<void>((r) => ffmpeg.stdin.once('drain', () => r()));
          }
        }
        if (end === totalFrames || end % 96 < BATCH_SIZE) {
          console.log(`  ${tag}: ${end}/${totalFrames} frames (${Math.round((end / totalFrames) * 100)}%)`);
        }
      }

      ffmpeg.stdin.end();
      await donePromise;
      const sizeMb = (fs.statSync(mp4Path).size / (1024 * 1024)).toFixed(2);
      const sec = ((Date.now() - start) / 1000).toFixed(1);
      console.log(`Rendered 3D ${tag}.mp4 (${sizeMb} MB, ${ep.durationSec}s, ${totalFrames} cap frames) in ${sec}s`);
    }
  } finally {
    await browser.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('Render failed:', err);
  process.exit(1);
});
