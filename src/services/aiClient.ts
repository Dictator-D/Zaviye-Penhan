import { buildAiEndpoint } from '../config/cloudConfig';
import { getClientDeviceId } from './supabaseClient';
import {
  evaluateQuestionOffline,
  evaluateVerdictOffline,
  getAssignedDifficultyTier,
} from '../logic/gameRules';
import type {
  AiMode,
  FinalVerdictResponse,
  InterrogationResponse,
  MysteryCase,
  VerdictType,
} from '../types/game';

/**
 * Network policy for the interrogation chat (a reply must ALWAYS arrive):
 *  - one overall budget per message (the timer also covers reading the body — a stalled
 *    body on a weak connection used to leave the chat "thinking" forever)
 *  - a quick network failure is retried once with the SAME clientMsgId; the Worker
 *    replays the stored answer, so a retry never yields a second, different verdict
 *  - anything else (timeout, 4xx/5xx, malformed JSON) falls back to the offline judge
 */
const INTERROGATE_BUDGET_MS = 9000;
const VERDICT_BUDGET_MS = 9500;
const RETRY_DELAY_MS = 600;
const MIN_TIME_FOR_RETRY_MS = 4000;

const VALID_VERDICTS: ReadonlySet<string> = new Set(['yes', 'no', 'close', 'irrelevant']);

type FetchLike = typeof fetch;

interface PostOptions {
  url: string;
  body: Record<string, unknown>;
  budgetMs: number;
  fetcher?: FetchLike;
  signal?: AbortSignal;
}

/** POST JSON with one deadline for headers + body and a single fast-failure retry. */
export async function postJsonWithBudget(opts: PostOptions): Promise<unknown | null> {
  const fetcher = opts.fetcher ?? fetch;
  const startedAt = Date.now();
  for (let attempt = 0; attempt < 2; attempt++) {
    const remaining = opts.budgetMs - (Date.now() - startedAt);
    if (remaining <= 300) return null;
    const controller = new AbortController();
    const onOuterAbort = () => controller.abort();
    opts.signal?.addEventListener('abort', onOuterAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), remaining);
    try {
      const res = await fetcher(opts.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts.body),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      return (await res.json()) as unknown; // still inside the deadline
    } catch {
      if (opts.signal?.aborted || controller.signal.aborted) return null; // timed out / cancelled
      // fast network error (offline blip, DNS, connection reset): retry once if time allows
      const left = opts.budgetMs - (Date.now() - startedAt);
      if (attempt === 0 && left > MIN_TIME_FOR_RETRY_MS) {
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        continue;
      }
      return null;
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onOuterAbort);
    }
  }
  return null;
}

function caseContextFor(caseItem: MysteryCase, assignedTier: string) {
  return caseItem.season === 2
    ? {
        title: caseItem.title,
        narrative: caseItem.narrative,
        hiddenTruth: caseItem.hiddenTruth,
        tier: assignedTier,
      }
    : undefined;
}

/** Validates a Worker reply; never lets an empty / off-schema payload reach the chat. */
export function parseInterrogationReply(data: unknown): InterrogationResponse | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (typeof d.verdict !== 'string' || !VALID_VERDICTS.has(d.verdict)) return null;
  const hint = typeof d.hint === 'string' ? d.hint.replace(/\s+/g, ' ').trim() : '';
  return {
    verdict: d.verdict as VerdictType,
    hint: hint || undefined,
    source: 'gemini',
    modelUsed: typeof d.modelUsed === 'string' ? d.modelUsed : undefined,
    id: typeof d.id === 'string' ? d.id : undefined,
    clientMsgId: typeof d.clientMsgId === 'string' ? d.clientMsgId : null,
    serverTime: typeof d.serverTime === 'number' ? d.serverTime : undefined,
  };
}

export function parseVerdictReply(data: unknown): FinalVerdictResponse | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (typeof d.solved !== 'boolean') return null;
  const feedback = typeof d.feedback === 'string' ? d.feedback.replace(/\s+/g, ' ').trim() : '';
  const warmth = d.warmth;
  return {
    solved: d.solved,
    warmth: d.solved
      ? 'solved'
      : warmth === 'hot' || warmth === 'warm' || warmth === 'cold'
        ? warmth
        : 'cold',
    feedback,
    source: 'gemini',
    modelUsed: typeof d.modelUsed === 'string' ? d.modelUsed : undefined,
  };
}

export async function askInterrogator(
  caseItem: MysteryCase,
  question: string,
  mode: AiMode,
  options: { clientMsgId?: string; fetcher?: FetchLike; signal?: AbortSignal } = {}
): Promise<InterrogationResponse> {
  if (mode === 'offline' || caseItem.aiInterrogation === false) {
    await new Promise((r) => setTimeout(r, 260));
    return evaluateQuestionOffline(caseItem, question);
  }

  const assignedTier = caseItem.tier ?? getAssignedDifficultyTier(caseItem.id);
  try {
    const data = await postJsonWithBudget({
      url: buildAiEndpoint('/api/ai/interrogate'),
      body: {
        caseId: caseItem.id,
        question,
        difficulty: assignedTier,
        clientMsgId: options.clientMsgId,
        caseContext: caseContextFor(caseItem, assignedTier),
        // 1.3.3: hashed install id → server-side per device + case daily question allowance (cost control)
        ...(getClientDeviceId() ? { device: getClientDeviceId() } : {}),
      },
      budgetMs: INTERROGATE_BUDGET_MS,
      fetcher: options.fetcher,
      signal: options.signal,
    });
    return parseInterrogationReply(data) ?? evaluateQuestionOffline(caseItem, question);
  } catch {
    return evaluateQuestionOffline(caseItem, question);
  }
}

export async function judgeFinalVerdict(
  caseItem: MysteryCase,
  answer: string,
  mode: AiMode,
  options: { clientMsgId?: string; fetcher?: FetchLike } = {}
): Promise<FinalVerdictResponse> {
  if (mode === 'offline') {
    await new Promise((r) => setTimeout(r, 320));
    return evaluateVerdictOffline(caseItem, answer);
  }

  const assignedTier = caseItem.tier ?? getAssignedDifficultyTier(caseItem.id);
  try {
    const data = await postJsonWithBudget({
      url: buildAiEndpoint('/api/ai/verdict'),
      body: {
        caseId: caseItem.id,
        answer,
        difficulty: assignedTier,
        clientMsgId: options.clientMsgId,
        caseContext: caseContextFor(caseItem, assignedTier),
      },
      budgetMs: VERDICT_BUDGET_MS,
      fetcher: options.fetcher,
    });
    const parsed = parseVerdictReply(data);
    if (!parsed) return evaluateVerdictOffline(caseItem, answer);
    if (!parsed.feedback) {
      parsed.feedback = parsed.solved
        ? `آفرین کارآگاه! حقیقت پنهان: ${caseItem.hiddenTruth}`
        : 'هنوز به هسته اصلی ماجرا نرسیده‌ای؛ زاویه دیگری را امتحان کن.';
    }
    return parsed;
  } catch {
    return evaluateVerdictOffline(caseItem, answer);
  }
}

export async function testAiConnection(): Promise<{
  ok: boolean;
  message: string;
  modelUsed?: string;
}> {
  try {
    const res = await fetch(buildAiEndpoint('/api/ai/test'), { method: 'POST' });
    const data = (await res.json()) as {
      ok?: boolean;
      modelUsed?: string;
      reply?: string;
      error?: string;
    };
    if (res.ok && data.ok) {
      return {
        ok: true,
        modelUsed: data.modelUsed,
        message: `اتصال زنده به ${data.modelUsed ?? 'gemini-3.1-flash-lite'} برقرار شد (${data.reply ?? 'آماده'}).`,
      };
    }
    return {
      ok: false,
      message: data.error ?? 'ارتباط با سرور هوش مصنوعی برقرار نشد.',
    };
  } catch {
    return {
      ok: false,
      message: 'خطای شبکه در ارتباط با سرور. حالت هوشمند آفلاین آماده پاسخ‌گویی است.',
    };
  }
}
