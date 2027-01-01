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
const RENDER_WIDTH = Number(process.env.RENDER_WIDTH ?? 480);
const RENDER_HEIGHT = Number(process.env.RENDER_HEIGHT ?? 854);
const OUT_WIDTH = Number(process.env.OUT_WIDTH ?? 720);
const OUT_HEIGHT = Number(process.env.OUT_HEIGHT ?? 1280);
const CAPTURE_FPS = Number(process.env.CAPTURE_FPS ?? 24);
const OUT_FPS = Number(process.env.OUT_FPS ?? CAPTURE_FPS);
const CRF = Number(process.env.CRF ?? 19);
const PRESET = process.env.PRESET ?? 'fast';
const MAXRATE = process.env.MAXRATE ?? '2800k';
const BUFSIZE = process.env.BUFSIZE ?? '5600k';
const BATCH_SIZE = Number(process.env.BATCH_SIZE ?? 6);
const JPEG_QUALITY = Number(process.env.JPEG_QUALITY ?? 0.92);
const POSTERS_ONLY = process.env.POSTERS_ONLY === '1';

// Optional chunk mode for timeout-safe high-FPS rendering:
//   START_FRAME=0 END_FRAME=768 CHUNK_OUT=/tmp/tag-02_0.mp4 npx tsx scripts/render_january_videos.ts 2
//   ASSEMBLE_ONLY=1 CHUNKS="/tmp/tag-02_0.mp4,/tmp/tag-02_1.mp4" npx tsx scripts/render_january_videos.ts 2
const START_FRAME = process.env.START_FRAME !== undefined ? Number(process.env.START_FRAME) : undefined;
const END_FRAME = process.env.END_FRAME !== undefined ? Number(process.env.END_FRAME) : undefined;
const CHUNK_OUT = process.env.CHUNK_OUT;
const ASSEMBLE_ONLY = process.env.ASSEMBLE_ONLY === '1';
const CHUNKS = process.env.CHUNKS ? process.env.CHUNKS.split(',').map((s) => s.trim()).filter(Boolean) : [];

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

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited ${code}: ${stderr}`));
    });
  });
}

async function run() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vd-3d-render-'));

  try {
    // Fast assemble mode: concatenate raw video chunks + mux fresh 48kHz AAC stereo audio into final MP4
    if (ASSEMBLE_ONLY) {
      if (selectedEpisodes.length !== 1 || CHUNKS.length === 0) {
        throw new Error('ASSEMBLE_ONLY requires exactly 1 episode day and CHUNKS list');
      }
      const ep = selectedEpisodes[0];
      const tag = `tag-${String(ep.day).padStart(2, '0')}`;
      const wavPath = path.join(tmpDir, `${tag}.wav`);
      const listPath = path.join(tmpDir, `${tag}.txt`);
      const mp4Path = path.join(OUT_DIR, `${tag}.mp4`);

      const wavBytes = renderEpisodeWavBytes(ep, 44100);
      fs.writeFileSync(wavPath, wavBytes);
      fs.writeFileSync(
        listPath,
        CHUNKS.map((c) => `file '${path.resolve(c).replace(/'/g, "'\\''")}'`).join('\n')
      );

      console.log(`Assembling ${tag}.mp4 from ${CHUNKS.length} chunk(s) at ${OUT_WIDTH}x${OUT_HEIGHT}@${OUT_FPS}fps (CRF ${CRF}, ${PRESET})...`);
      await runFfmpeg([
        '-y',
        '-loglevel',
        'error',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        listPath,
        '-i',
        wavPath,
        '-c:v',
        'libx264',
        '-profile:v',
        'main',
        '-level:v',
        '4.0',
        '-preset',
        PRESET,
        '-crf',
        String(CRF),
        '-maxrate',
        MAXRATE,
        '-bufsize',
        BUFSIZE,
        '-pix_fmt',
        'yuv420p',
        '-r',
        String(OUT_FPS),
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
      ]);

      const sizeMb = (fs.statSync(mp4Path).size / (1024 * 1024)).toFixed(2);
      console.log(`Assembled ${tag}.mp4 (${sizeMb} MB, ${ep.durationSec}s, ${OUT_FPS}fps unique)`);
      return;
    }

    const bundlePath = path.join(tmpDir, 'renderer3d.js');
    console.log(
      `Bundling Three.js 3D POV renderer (${RENDER_WIDTH}x${RENDER_HEIGHT}@${CAPTURE_FPS}fps -> ${OUT_WIDTH}x${OUT_HEIGHT}@${OUT_FPS}fps, CRF ${CRF}) for ${selectedEpisodes.length} episode(s)...`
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
        const isChunk = Boolean(CHUNK_OUT);

        // 1. Synthesize deterministic v2 stereo reverb 44.1kHz WAV (64s) for full renders
        if (!POSTERS_ONLY && !isChunk) {
          const wavBytes = renderEpisodeWavBytes(ep, 44100);
          fs.writeFileSync(wavPath, wavBytes);
        }

        // 2. Load real Manhattan dusk photo textures (Day 1) & initialize pure-3D Three.js WebGL scene
        let photoDataUrls: Record<string, string> | null = null;
        if (ep.day === 1) {
          const toDataUrl = (relPath: string) =>
            `data:image/jpeg;base64,${fs.readFileSync(path.resolve(relPath)).toString('base64')}`;
          photoDataUrls = {
            brickFacade: toDataUrl('src/assets/images/nyc_brick_facade_1798795213849.jpg'),
            glassFacade: toDataUrl('src/assets/images/nyc_glass_facade_1798795212959.jpg'),
            stoneFacade: toDataUrl('src/assets/images/nyc_stone_facade_1798795212666.jpg'),
            rooftop: toDataUrl('src/assets/images/nyc_rooftop_aerial_1798795213264.jpg'),
            duskHorizon: toDataUrl('src/assets/images/nyc_dusk_horizon_1798795216369.jpg'),
            parkGrass: toDataUrl('src/assets/images/nyc_park_ground_1798795216049.jpg'),
          };
        }

        const initOk: boolean = await page.evaluate(
          async ({
            day,
            w,
            h,
            photos,
          }: {
            day: number;
            w: number;
            h: number;
            photos: Record<string, string> | null;
          }) => {
            const win = window as unknown as {
              __ctrl?: { renderAt: (t: number) => void; dispose: () => void };
              __episodes: Array<{ day: number }>;
              __createPov3DController: (
                gl: HTMLCanvasElement,
                hud: HTMLCanvasElement,
                ep: unknown,
                w: number,
                h: number,
                photoAssets?: Record<string, HTMLImageElement | null>
              ) => { renderAt: (t: number) => void; dispose: () => void };
            };
            let decoded: Record<string, HTMLImageElement | null> | undefined;
            if (photos) {
              decoded = {};
              await Promise.all(
                Object.entries(photos).map(async ([k, src]) => {
                  const img = new Image();
                  img.src = src;
                  await img.decode();
                  decoded![k] = img;
                })
              );
            }
            win.__ctrl?.dispose();
            const epObj = win.__episodes.find((e) => e.day === day);
            if (!epObj) return false;
            const glCanvas = document.getElementById('gl') as HTMLCanvasElement;
            const hudCanvas = document.getElementById('hud') as HTMLCanvasElement;
            win.__ctrl = win.__createPov3DController(glCanvas, hudCanvas, epObj, w, h, decoded);
            return true;
          },
          { day: ep.day, w: RENDER_WIDTH, h: RENDER_HEIGHT, photos: photoDataUrls }
        );
        if (!initOk) throw new Error(`Could not init 3D controller for ${tag}`);

        // 3. Save crisp dramatic high-altitude single-POV poster frame (skip on non-zero chunks)
        const totalFramesAll = Math.round(ep.durationSec * CAPTURE_FPS);
        const startFrame = Math.max(0, START_FRAME ?? 0);
        const endFrame = Math.min(totalFramesAll, END_FRAME ?? totalFramesAll);

        if (!isChunk || startFrame === 0) {
          const posterTime = ep.durationSec * (ep.sceneType === 'trampoline' ? 0.72 : 0.64);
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
            { t: posterTime, w: RENDER_WIDTH, h: RENDER_HEIGHT, q: 0.92 }
          );
          fs.writeFileSync(posterPath, Buffer.from(posterB64, 'base64'));
          if (POSTERS_ONLY) {
            console.log(`Poster ${tag}.jpg captured in ${((Date.now() - start) / 1000).toFixed(1)}s`);
            continue;
          }
        }

        // 4. Pipe composited 3D+HUD JPEG frames directly into ffmpeg
        // Chunk mode outputs near-lossless intermediate MP4 (no audio) for lossless concat assembly.
        const outFile = isChunk ? path.resolve(CHUNK_OUT!) : mp4Path;
        const ffArgs = isChunk
          ? [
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
              '-vf',
              `scale=${OUT_WIDTH}:${OUT_HEIGHT}:flags=lanczos`,
              '-r',
              String(OUT_FPS),
              '-c:v',
              'libx264',
              '-preset',
              'ultrafast',
              '-crf',
              '14',
              '-pix_fmt',
              'yuv420p',
              '-an',
              outFile,
            ]
          : [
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
              '-r',
              String(OUT_FPS),
              '-c:v',
              'libx264',
              '-profile:v',
              'main',
              '-level:v',
              '4.0',
              '-preset',
              PRESET,
              '-crf',
              String(CRF),
              '-maxrate',
              MAXRATE,
              '-bufsize',
              BUFSIZE,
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
              outFile,
            ];

        const ffmpeg = spawn('ffmpeg', ffArgs, { stdio: ['pipe', 'ignore', 'pipe'] });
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

        for (let f = startFrame; f < endFrame; f += BATCH_SIZE) {
          const end = Math.min(endFrame, f + BATCH_SIZE);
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
          const doneCount = end - startFrame;
          const totalCount = endFrame - startFrame;
          if (end === endFrame || doneCount % 120 < BATCH_SIZE) {
            console.log(`  ${tag}: frames ${startFrame}..${end}/${endFrame} (${Math.round((doneCount / totalCount) * 100)}%)`);
          }
        }

        ffmpeg.stdin.end();
        await donePromise;
        const sizeMb = (fs.statSync(outFile).size / (1024 * 1024)).toFixed(2);
        const sec = ((Date.now() - start) / 1000).toFixed(1);
        console.log(`Rendered ${path.basename(outFile)} (${sizeMb} MB, ${endFrame - startFrame} unique frames @ ${CAPTURE_FPS}fps) in ${sec}s`);
      }
    } finally {
      await browser.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('Render failed:', err);
  process.exit(1);
});
