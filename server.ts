import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import {
  extractCitationsFromSteps,
  safeParseJson,
  validateAuditInput,
  validateStudioInput,
} from './src/utils/strategyMath.ts';
import type { HookAuditResult, StudioProductionPack } from './src/types/strategy.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED')) {
    return {
      status: 403,
      message:
        'Der Gemini-API-Schlüssel ist ungültig oder fehlt. Bitte prüfe die Konfiguration in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message:
        'Das aktuelle API-Kontingent wurde erreicht. Bitte versuche es in einem Moment erneut oder prüfe dein Tarif-Kontingent in Settings > Secrets.',
    };
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    return {
      status: 404,
      message: 'Das angeforderte KI-Modell wurde nicht gefunden.',
    };
  }
  return {
    status: 502,
    message: `KI-Anfrage fehlgeschlagen: ${raw.slice(0, 220)}`,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Serve pre-rendered January 2027 MP4 videos & poster images cleanly with Range support
  const distVideosDir = path.resolve(__dirname, 'dist', 'videos');
  const publicVideosDir = fs.existsSync(path.resolve(__dirname, 'public', 'videos'))
    ? path.resolve(__dirname, 'public', 'videos')
    : distVideosDir;
  app.use('/videos', express.static(publicVideosDir, { acceptRanges: true, maxAge: '1d' }));

  // Direct verified MP4 download with Range support, ftyp check, explicit Content-Length & nosniff
  app.get('/api/video/download/:day', async (req, res) => {
    const dayNum = Number(req.params.day);
    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 14) {
      res.status(400).json({ error: 'Ungültige Episoden-Nummer.' });
      return;
    }
    const tag = `tag-${String(dayNum).padStart(2, '0')}`;
    const filePath = path.join(publicVideosDir, 'january', `${tag}.mp4`);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Video-Datei nicht gefunden.' });
      return;
    }
    try {
      const fh = await fs.promises.open(filePath, 'r');
      try {
        const header = Buffer.alloc(12);
        await fh.read(header, 0, 12, 0);
        if (header.toString('ascii', 4, 8) !== 'ftyp') {
          res.status(500).json({ error: 'Video-Datei auf dem Server ist ungültig.' });
          return;
        }
      } finally {
        await fh.close();
      }
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${tag}-viral-pov-3d-64s.mp4"`
      );
      res.sendFile(filePath, { acceptRanges: true }, (err) => {
        if (err && !res.headersSent) {
          res.status(500).json({ error: 'Download fehlgeschlagen.' });
        }
      });
    } catch {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Download fehlgeschlagen.' });
      }
    }
  });

  // Transcode browser-recorded WebM/MP4 (Canvas + Web Audio) into universally compatible TikTok H.264/AAC MP4
  app.post(
    '/api/video/mux-mp4',
    express.raw({ type: ['application/octet-stream', 'video/*'], limit: '120mb' }),
    async (req, res) => {
      const payload = req.body as Buffer | undefined;
      if (!payload || !Buffer.isBuffer(payload) || payload.length < 4096) {
        res.status(400).json({ error: 'Ungültige oder leere Videodaten.' });
        return;
      }
      const id = crypto.randomBytes(8).toString('hex');
      const tmpDir = os.tmpdir();
      const inputPath = path.join(tmpDir, `vd-in-${id}.bin`);
      const outputPath = path.join(tmpDir, `vd-out-${id}.mp4`);

      const cleanup = () => {
        try {
          if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath);
        } catch {
          // ignore
        }
        try {
          if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
        } catch {
          // ignore
        }
      };

      try {
        await fs.promises.writeFile(inputPath, payload);
        await new Promise<void>((resolve, reject) => {
          execFile(
            'ffmpeg',
            [
              '-y',
              '-fflags',
              '+genpts',
              '-err_detect',
              'ignore_err',
              '-i',
              inputPath,
              '-map',
              '0:v:0',
              '-map',
              '0:a:0?',
              '-c:v',
              'libx264',
              '-profile:v',
              'main',
              '-level:v',
              '4.0',
              '-preset',
              'fast',
              '-crf',
              '19',
              '-pix_fmt',
              'yuv420p',
              '-vsync',
              'cfr',
              '-r',
              '30',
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
              outputPath,
            ],
            { timeout: 180_000 },
            (err) => (err ? reject(err) : resolve())
          );
        });

        // Verify output MP4 is intact & decodable before returning to user
        await new Promise<void>((resolve, reject) => {
          execFile(
            'ffprobe',
            [
              '-v',
              'error',
              '-show_entries',
              'format=duration',
              '-of',
              'default=noprint_wrappers=1:nokey=1',
              outputPath,
            ],
            { timeout: 15_000 },
            (err, stdout) => {
              const dur = Number(String(stdout).trim());
              if (err || !Number.isFinite(dur) || dur < 1) {
                reject(new Error(`Invalid MP4 output duration: ${stdout}`));
              } else {
                resolve();
              }
            }
          );
        });

        const mp4Bytes = await fs.promises.readFile(outputPath);
        const safeNameHeader =
          String(req.headers['x-episode-name'] ?? 'viral-pov')
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(0, 48) || 'viral-pov';
        if (mp4Bytes.length < 40_000 || mp4Bytes.toString('ascii', 4, 8) !== 'ftyp') {
          throw new Error('Generated MP4 missing ftyp header');
        }
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Length', String(mp4Bytes.length));
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Disposition', `attachment; filename="${safeNameHeader}.mp4"`);
        res.send(mp4Bytes);
      } catch (err) {
        console.error('ffmpeg mux failed:', err);
        res.status(502).json({
          error: 'MP4-Konvertierung fehlgeschlagen. Bitte lade die fertig geprüfte Datei oder versuche es erneut.',
        });
      } finally {
        cleanup();
      }
    }
  );

  app.post('/api/studio/generate', async (req, res) => {
    const { nicheTitle, topic, market, durationSeconds, styleTone, includeLoop } = req.body ?? {};
    const parsedDuration = Number(durationSeconds);
    const validationError = validateStudioInput(String(topic ?? ''), parsedDuration);
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }

    const safeNiche = String(nicheTitle ?? 'KI-Kurzvideo').slice(0, 120);
    const safeTopic = String(topic).trim().slice(0, 260);
    const safeMarket = String(market ?? 'DACH (Deutsch)').slice(0, 60);
    const safeTone = String(styleTone ?? 'Analytisch & fesselnd').slice(0, 100);
    const sceneCount = parsedDuration <= 25 ? 4 : parsedDuration <= 45 ? 6 : 8;
    const isRewardsEligible = parsedDuration >= 60;

    try {
      const prompt = [
        `Erstelle ein vollständiges, drehfertiges, extrem praxisnahes TikTok-Produktionspaket für ein KI-generiertes Video.`,
        `Zielmarkt & Sprache des Skripts: ${safeMarket}. (Die Analyse, Erklärungen und Checkliste bitte immer auf Deutsch.)`,
        `Nische / Format: ${safeNiche}`,
        `Konkretes Thema: ${safeTopic}`,
        `Exakte Ziel-Länge: ${parsedDuration} Sekunden (${isRewardsEligible ? 'Creator-Rewards-fähig, >60s! Achte auf Spannungsbogen ohne Füllmaterial' : 'Kurz-Loop / Reichweiten-Format unter 60s'})`,
        `Tonalität / Stil: ${safeTone}`,
        `Nahtloser Loop gewünscht: ${includeLoop ? 'Ja — letzter Satz und letztes Bild müssen nahtlos in Sekunde 0 zurückführen.' : 'Nein — starker Kommentar-Trigger am Ende.'}`,
        `Erzeuge exakt ${sceneCount} zeitlich lückenlos aufeinanderfolgende Szenen (z.B. 0–3s, 3–8s, ...).`,
        `Wichtige Qualitätsregeln:`,
        `- Keine Floskeln wie "In der heutigen Welt" oder "Hallo Leute".`,
        `- Erste 1–3 Sekunden müssen einen sofortigen visuellen und inhaltlichen Scroll-Stopper enthalten.`,
        `- Die visualPrompt- und motionPrompt-Felder sollen auf ENGLISCH, hochpräzise und sofort kopierbar für Veo 3 / Kling / Sora 2 sein (immer im 9:16 Hochformat, konkrete Kamera, Licht, Textur, keine Text-Artefakte).`,
        `- Alle On-Screen-Texte kurz (2–5 Wörter pro Beat) und innerhalb der TikTok Safe-Zone.`,
        `- Beziehe die aktuelle EU-AI-Act- / TikTok-AIGC-Kennzeichnungspflicht in die Checkliste ein.`,
      ].join('\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'Du bist ein erfahrener Viral-Video-Strategist und Regisseur für hochqualitative KI-generierte TikTok-Formate im DACH- und globalen Markt. Du vermeidest generischen AI-Slop und lieferst ausschließlich prägnante, psychologisch fundierte Skripte, Schnitt-Taktungen und fotorealistische Produktions-Prompts.',
        input: prompt,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              strategicAngle: { type: 'string' },
              hooks: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    type: { type: 'string' },
                    spoken: { type: 'string' },
                    visualAction: { type: 'string' },
                    onScreenText: { type: 'string' },
                  },
                  required: ['type', 'spoken', 'visualAction', 'onScreenText'],
                },
              },
              fullVoiceoverScript: { type: 'string' },
              voiceDirection: { type: 'string' },
              scenes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    timeRange: { type: 'string' },
                    beatLabel: { type: 'string' },
                    voiceoverLine: { type: 'string' },
                    onScreenText: { type: 'string' },
                    visualPrompt: { type: 'string' },
                    motionPrompt: { type: 'string' },
                    sfxAndCut: { type: 'string' },
                  },
                  required: [
                    'timeRange',
                    'beatLabel',
                    'voiceoverLine',
                    'onScreenText',
                    'visualPrompt',
                    'motionPrompt',
                    'sfxAndCut',
                  ],
                },
              },
              loopTransitionTip: { type: 'string' },
              caption: { type: 'string' },
              seoKeywords: { type: 'array', items: { type: 'string' } },
              hashtags: { type: 'array', items: { type: 'string' } },
              complianceChecklist: { type: 'array', items: { type: 'string' } },
              bestPostingNotes: { type: 'string' },
            },
            required: [
              'title',
              'strategicAngle',
              'hooks',
              'fullVoiceoverScript',
              'voiceDirection',
              'scenes',
              'loopTransitionTip',
              'caption',
              'seoKeywords',
              'hashtags',
              'complianceChecklist',
              'bestPostingNotes',
            ],
          },
        },
      });

      const parsed = safeParseJson<
        Omit<StudioProductionPack, 'id' | 'createdAt' | 'nicheTitle' | 'market' | 'durationSeconds'>
      >(interaction.output_text);

      if (!parsed || !Array.isArray(parsed.scenes) || !Array.isArray(parsed.hooks)) {
        res.status(502).json({
          error: 'Die KI-Antwort konnte nicht strukturiert verarbeitet werden. Bitte versuche es erneut.',
        });
        return;
      }

      const pack: StudioProductionPack = {
        id: `pack-${Date.now()}`,
        createdAt: new Date().toISOString(),
        nicheTitle: safeNiche,
        market: safeMarket,
        durationSeconds: parsedDuration,
        ...parsed,
      };

      res.json({ pack });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/studio/audit', async (req, res) => {
    const { hookText, scriptText, nicheTitle, durationSeconds } = req.body ?? {};
    const validationError = validateAuditInput(String(hookText ?? ''), String(scriptText ?? ''));
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'Du bist ein kritischer TikTok-Retention-Editor. Du erkennst sofort generische KI-Floskeln (AI-Slop), schwache 3-Sekunden-Hooks und Abbruchpunkte. Antworte direkt, konstruktiv und vollständig auf Deutsch.',
        input: [
          `Prüfe diesen TikTok-Entwurf für die Nische "${String(nicheTitle ?? 'Allgemein').slice(0, 100)}" (${Number(durationSeconds) || 45} Sekunden):`,
          `HOOK (0–3s): ${String(hookText).trim().slice(0, 500)}`,
          `SKRIPT:\n${String(scriptText).trim().slice(0, 3500)}`,
          `Liefere eine schonungslose Retention-Einschätzung, warne vor typischen KI-Floskeln, nenne konkrete Stärken/Schwächen und schreibe 3 deutlich stärkere Hook-Alternativen.`,
        ].join('\n\n'),
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              verdict: { type: 'string' },
              retentionRiskLevel: { type: 'string', enum: ['Niedrig', 'Mittel', 'Hoch'] },
              aiSlopWarnings: { type: 'array', items: { type: 'string' } },
              strengths: { type: 'array', items: { type: 'string' } },
              improvements: { type: 'array', items: { type: 'string' } },
              rewrittenHooks: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    angle: { type: 'string' },
                    text: { type: 'string' },
                    reason: { type: 'string' },
                  },
                  required: ['angle', 'text', 'reason'],
                },
              },
              pacingAdvice: { type: 'string' },
            },
            required: [
              'verdict',
              'retentionRiskLevel',
              'aiSlopWarnings',
              'strengths',
              'improvements',
              'rewrittenHooks',
              'pacingAdvice',
            ],
          },
        },
      });

      const audit = safeParseJson<HookAuditResult>(interaction.output_text);
      if (!audit) {
        res.status(502).json({
          error: 'Die Skript-Prüfung konnte nicht ausgewertet werden. Bitte versuche es erneut.',
        });
        return;
      }

      res.json({ audit });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/trends/search', async (req, res) => {
    const { query } = req.body ?? {};
    const safeQuery = String(query ?? '').trim().slice(0, 220);
    if (safeQuery.length < 3) {
      res.status(400).json({ error: 'Bitte gib einen Suchbegriff mit mindestens 3 Zeichen ein.' });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'Du bist ein Echtzeit-Analyst für TikTok-Trends, KI-Videogenerierung und Algorithmus-Updates. Antworte strukturiert auf Deutsch und stütze dich ausschließlich auf aktuelle Web-Ergebnisse. Erfinde keine Kennzahlen oder Fake-Trends.',
        input: [
          `Recherchiere im Web aktuelle, nachweisbare Erkenntnisse zu: "${safeQuery}".`,
          `Fokus: Was funktioniert gerade konkret auf TikTok mit KI-generierten Videos (Formate, Retention-Mechaniken, Tools, Creator-Rewards-Regeln, DACH- vs. globaler Markt)?`,
          `Gib zuerst eine prägnante Einordnung (2–4 Sätze), dann 4 konkrete, sofort umsetzbare Trend-Muster als JSON.`,
        ].join('\n'),
        tools: [{ type: 'google_search' }],
        store: false,
      });

      const rawText = interaction.output_text?.trim() ?? '';
      const sources = extractCitationsFromSteps(interaction.steps);

      if (!rawText) {
        res.status(502).json({
          error: 'Es konnten keine aktuellen Web-Ergebnisse abgerufen werden. Bitte versuche eine andere Anfrage.',
        });
        return;
      }

      res.json({
        query: safeQuery,
        rawText,
        sources,
        searchedAt: new Date().toISOString(),
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  const distPath = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distPath);

  if (isProd) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    app.use((req, res, next) => {
      if (req.method === 'GET' && (req.path === '/' || req.path === '/index.html')) {
        res.setHeader('Cache-Control', 'no-store, must-revalidate');
      }
      next();
    });
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
