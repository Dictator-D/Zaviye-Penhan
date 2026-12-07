import { buildAiEndpoint } from '../config/cloudConfig';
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
} from '../types/game';

export async function askInterrogator(
  caseItem: MysteryCase,
  question: string,
  mode: AiMode
): Promise<InterrogationResponse> {
  if (mode === 'offline') {
    await new Promise((r) => setTimeout(r, 260));
    return evaluateQuestionOffline(caseItem, question);
  }

  const assignedTier = caseItem.tier ?? getAssignedDifficultyTier(caseItem.id);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const res = await fetch(buildAiEndpoint('/api/ai/interrogate'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        caseId: caseItem.id,
        question,
        difficulty: assignedTier,
        caseContext:
          caseItem.season === 2
            ? {
                title: caseItem.title,
                narrative: caseItem.narrative,
                hiddenTruth: caseItem.hiddenTruth,
                tier: assignedTier,
              }
            : undefined,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      return evaluateQuestionOffline(caseItem, question);
    }

    const data = (await res.json()) as InterrogationResponse;
    if (data && data.verdict) {
      return data;
    }
    return evaluateQuestionOffline(caseItem, question);
  } catch {
    return evaluateQuestionOffline(caseItem, question);
  }
}

export async function judgeFinalVerdict(
  caseItem: MysteryCase,
  answer: string,
  mode: AiMode
): Promise<FinalVerdictResponse> {
  if (mode === 'offline') {
    await new Promise((r) => setTimeout(r, 320));
    return evaluateVerdictOffline(caseItem, answer);
  }

  const assignedTier = caseItem.tier ?? getAssignedDifficultyTier(caseItem.id);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9500);
    const res = await fetch(buildAiEndpoint('/api/ai/verdict'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        caseId: caseItem.id,
        answer,
        difficulty: assignedTier,
        caseContext:
          caseItem.season === 2
            ? {
                title: caseItem.title,
                narrative: caseItem.narrative,
                hiddenTruth: caseItem.hiddenTruth,
                tier: assignedTier,
              }
            : undefined,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      return evaluateVerdictOffline(caseItem, answer);
    }

    const data = (await res.json()) as FinalVerdictResponse;
    if (typeof data?.solved === 'boolean') {
      return data;
    }
    return evaluateVerdictOffline(caseItem, answer);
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

