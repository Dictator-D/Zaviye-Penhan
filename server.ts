import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';
import { MYSTERY_CASES } from './src/data/cases';
import { SEASON_TWO_SAMPLE_CASES } from './src/data/seasonTwoCases';

const ALL_SERVER_CASES = [...MYSTERY_CASES, ...SEASON_TWO_SAMPLE_CASES];

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PRIMARY_MODEL = 'gemini-3.1-flash-lite';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite-preview';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateWithModelFallback<T>(
  ai: GoogleGenAI,
  fn: (model: string) => Promise<T>
): Promise<{ result: T; modelUsed: string }> {
  try {
    const result = await fn(PRIMARY_MODEL);
    return { result, modelUsed: PRIMARY_MODEL };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = (err as { status?: number })?.status;
    if (status === 404 || msg.includes('404') || msg.includes('NOT_FOUND') || msg.includes('not found')) {
      const result = await fn(FALLBACK_MODEL);
      return { result, modelUsed: FALLBACK_MODEL };
    }
    throw err;
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.post('/api/ai/test', async (_req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        ok: false,
        error: 'کلید سرور Gemini تنظیم نشده است. می‌توانید در حالت هوشمند آفلاین بازی کنید یا کلید را در تنظیمات محیطی سرور قرار دهید.',
      });
    }

    try {
      const { result, modelUsed } = await generateWithModelFallback(ai, (model) =>
        ai.models.generateContent({
          model,
          contents: 'فقط کلمه «آماده» را به فارسی برگردان.',
        })
      );
      return res.json({
        ok: true,
        modelUsed,
        reply: (result.text ?? 'آماده').trim(),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'خطا در برقراری ارتباط با Gemini';
      return res.status(502).json({
        ok: false,
        error: `اتصال به Gemini برقرار نشد: ${message}`,
      });
    }
  });

  app.post('/api/ai/interrogate', async (req, res) => {
    const { caseId, question, caseContext } = req.body ?? {};
    const parsedId = Number(caseId);
    const cleanedQuestion = typeof question === 'string' ? question.trim() : '';

    if (!Number.isInteger(parsedId) || !cleanedQuestion || cleanedQuestion.length > 350) {
      return res.status(400).json({ error: 'درخواست نامعتبر است.' });
    }

    const builtInCase = ALL_SERVER_CASES.find((c) => c.id === parsedId);
    const caseItem =
      builtInCase ??
      (caseContext &&
      typeof caseContext.title === 'string' &&
      typeof caseContext.narrative === 'string' &&
      typeof caseContext.hiddenTruth === 'string'
        ? {
            title: caseContext.title.slice(0, 120),
            narrative: caseContext.narrative.slice(0, 900),
            hiddenTruth: caseContext.hiddenTruth.slice(0, 600),
          }
        : null);
    if (!caseItem) {
      return res.status(404).json({ error: 'پرونده مورد نظر یافت نشد.' });
    }

    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'GEMINI_KEY_UNCONFIGURED',
      });
    }

    try {
      const systemInstruction = `تو بازپرس ارشد یک بازی کارآگاهی تفکر جانبی به زبان فارسی به نام «زاویه پنهان» هستی.
قوانین حیاتی:
1. بازیکن یک سؤال بله/خیر برای کشف حقیقت پنهان پرونده می‌پرسد.
2. بر اساس «داستان پرونده» و «حقیقت پنهان»، فقط یکی از چهار برچسب دقیق را انتخاب کن:
   - "yes": پاسخ سؤال بازیکن بله است.
   - "no": پاسخ سؤال بازیکن خیر است.
   - "close": بازیکن به نکته مهمی نزدیک شده ولی سؤال دقیقاً بله یا خیر قطعی نیست یا بخشی از آن درست است.
   - "irrelevant": سؤال به حل معما ربطی ندارد.
3. در فیلد "hint" فقط یک جمله کوتاه و اتمسفریک کارآگاهی به فارسی (حداکثر ۱۲ کلمه) بنویس که هرگز حقیقت پنهان را لو ندهد.
4. هرگز از ایموجی استفاده نکن.`;

      const prompt = `عنوان پرونده: ${caseItem.title}
داستان پرونده: ${caseItem.narrative}
حقیقت پنهان (فقط برای قضاوت تو - هرگز لو نده): ${caseItem.hiddenTruth}
سؤال بازیکن: ${cleanedQuestion}`;

      const { result, modelUsed } = await generateWithModelFallback(ai, (model) =>
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                verdict: {
                  type: Type.STRING,
                  enum: ['yes', 'no', 'close', 'irrelevant'],
                },
                hint: {
                  type: Type.STRING,
                },
              },
              required: ['verdict', 'hint'],
            },
          },
        })
      );

      const parsed = JSON.parse((result.text ?? '{}').trim()) as {
        verdict?: string;
        hint?: string;
      };
      const validVerdicts = new Set(['yes', 'no', 'close', 'irrelevant']);
      const verdict = validVerdicts.has(parsed.verdict ?? '') ? parsed.verdict : 'irrelevant';

      return res.json({
        verdict,
        hint: (parsed.hint ?? '').trim().slice(0, 140),
        source: 'gemini',
        modelUsed,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'AI_ERROR';
      return res.status(502).json({ error: message });
    }
  });

  app.post('/api/ai/verdict', async (req, res) => {
    const { caseId, answer, caseContext } = req.body ?? {};
    const parsedId = Number(caseId);
    const cleanedAnswer = typeof answer === 'string' ? answer.trim() : '';

    if (!Number.isInteger(parsedId) || !cleanedAnswer || cleanedAnswer.length > 600) {
      return res.status(400).json({ error: 'پاسخ نامعتبر است.' });
    }

    const builtInCase = ALL_SERVER_CASES.find((c) => c.id === parsedId);
    const caseItem =
      builtInCase ??
      (caseContext &&
      typeof caseContext.title === 'string' &&
      typeof caseContext.narrative === 'string' &&
      typeof caseContext.hiddenTruth === 'string'
        ? {
            title: caseContext.title.slice(0, 120),
            narrative: caseContext.narrative.slice(0, 900),
            hiddenTruth: caseContext.hiddenTruth.slice(0, 600),
          }
        : null);
    if (!caseItem) {
      return res.status(404).json({ error: 'پرونده مورد نظر یافت نشد.' });
    }

    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'GEMINI_KEY_UNCONFIGURED',
      });
    }

    try {
      const systemInstruction = `تو داور معنایی بازی کارآگاهی فارسی «زاویه پنهان» هستی.
پاسخ نهایی بازیکن را از نظر معنایی با «حقیقت پنهان» مقایسه کن.
قوانین حیاتی:
1. تطابق دقیق واژگان لازم نیست؛ اگر بازیکن اصل و هسته مرکزی حقیقت پنهان را درک و بیان کرده باشد، solved را true بگذار.
2. اگر نزدیک است ولی هسته اصلی را نگفته، solved را false و warmth را "hot" یا "warm" بگذار و یک راهنمایی کوتاه بدون لو دادن جواب بنویس.
3. اگر دور است، solved را false و warmth را "cold" بگذار و بدون لو دادن حقیقت او را به پرسش بیشتر هدایت کن.
4. زبان خروجی کاملاً فارسی و بدون هیچ‌گونه ایموجی باشد.`;

      const prompt = `عنوان پرونده: ${caseItem.title}
داستان پرونده: ${caseItem.narrative}
حقیقت پنهان اصلی: ${caseItem.hiddenTruth}
پاسخ نهایی بازیکن: ${cleanedAnswer}`;

      const { result, modelUsed } = await generateWithModelFallback(ai, (model) =>
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                solved: { type: Type.BOOLEAN },
                warmth: {
                  type: Type.STRING,
                  enum: ['solved', 'hot', 'warm', 'cold'],
                },
                feedback: { type: Type.STRING },
              },
              required: ['solved', 'warmth', 'feedback'],
            },
          },
        })
      );

      const parsed = JSON.parse((result.text ?? '{}').trim()) as {
        solved?: boolean;
        warmth?: 'solved' | 'hot' | 'warm' | 'cold';
        feedback?: string;
      };

      return res.json({
        solved: Boolean(parsed.solved),
        warmth: parsed.solved ? 'solved' : parsed.warmth ?? 'cold',
        feedback:
          (parsed.feedback ?? '').trim().slice(0, 220) ||
          (parsed.solved
            ? `آفرین کارآگاه! حقیقت پنهان: ${caseItem.hiddenTruth}`
            : 'هنوز به هسته اصلی ماجرا نرسیده‌ای؛ زاویه دیگری را امتحان کن.'),
        source: 'gemini',
        modelUsed,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'AI_ERROR';
      return res.status(502).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`[زاویه پنهان] Server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
