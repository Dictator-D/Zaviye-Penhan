import { CLOUD_CONFIG } from '../config/cloudConfig';
import { MYSTERY_CASES } from '../data/cases';
import { SEASON_TWO_SAMPLE_CASES, SEASON_TWO_TITLE } from '../data/seasonTwoCases';
import { getAssignedDifficultyTier } from './gameRules';
import type {
  DownloadedContentStore,
  MysteryCase,
  PlayerSegmentId,
  PlayerSegmentSnapshot,
  PlayerState,
  RemoteContentPayload,
} from '../types/game';

export const DOWNLOADED_CONTENT_STORAGE_KEY = 'zavieh_penhan_downloaded_content_v1';
export const SEGMENT_STORAGE_KEY = 'zavieh_penhan_player_segment_v1';
export const BASE_CONTENT_VERSION = 1;
export const INACTIVE_THRESHOLD_MS = 48 * 60 * 60 * 1000; // 48 hours

export const SEGMENT_LABELS_FA: Record<PlayerSegmentId, string> = {
  completed: 'تموم‌کرده',
  active_midway: 'وسط‌راهی فعال',
  inactive_midway: 'وسط‌راهی غایب',
};

export const SEGMENT_NOTIFICATION_STRATEGY: Record<
  PlayerSegmentId,
  PlayerSegmentSnapshot['notificationStrategy']
> = {
  completed: 'instant_new_stages',
  active_midway: 'silent_no_interrupt',
  inactive_midway: 'friendly_reminder',
};

export function createDefaultContentStore(): DownloadedContentStore {
  return {
    version: BASE_CONTENT_VERSION,
    seenVersion: BASE_CONTENT_VERSION,
    seasonTwoUnlocked: false,
    seasonTwoTitle: SEASON_TWO_TITLE,
    extraCases: [],
    simulatedSeasonTwo: false,
  };
}

export function loadDownloadedContent(): DownloadedContentStore {
  const fallback = createDefaultContentStore();
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(DOWNLOADED_CONTENT_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<DownloadedContentStore>;
    return {
      version:
        typeof parsed.version === 'number' && parsed.version >= BASE_CONTENT_VERSION
          ? parsed.version
          : BASE_CONTENT_VERSION,
      seenVersion:
        typeof parsed.seenVersion === 'number' && parsed.seenVersion >= BASE_CONTENT_VERSION
          ? parsed.seenVersion
          : BASE_CONTENT_VERSION,
      seasonTwoUnlocked: Boolean(parsed.seasonTwoUnlocked),
      seasonTwoTitle:
        typeof parsed.seasonTwoTitle === 'string' && parsed.seasonTwoTitle.trim()
          ? parsed.seasonTwoTitle
          : SEASON_TWO_TITLE,
      announcementLabel:
        typeof parsed.announcementLabel === 'string' ? parsed.announcementLabel : undefined,
      extraCases: Array.isArray(parsed.extraCases) ? parsed.extraCases : [],
      simulatedSeasonTwo: Boolean(parsed.simulatedSeasonTwo),
    };
  } catch {
    return fallback;
  }
}

export function saveDownloadedContent(store: DownloadedContentStore): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DOWNLOADED_CONTENT_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

/**
 * Merges built-in Season 1 cases with any downloaded or simulated extra stages
 * (supporting both extra stages in Season 1 and unlocked Season 2 stages).
 */
export function getAllAvailableCases(store: DownloadedContentStore): MysteryCase[] {
  const map = new Map<number, MysteryCase>();
  for (const baseCase of MYSTERY_CASES) {
    map.set(baseCase.id, {
      ...baseCase,
      season: baseCase.season ?? 1,
      tier: baseCase.tier ?? getAssignedDifficultyTier(baseCase.id),
    });
  }
  for (const extra of store.extraCases) {
    if (extra && typeof extra.id === 'number' && typeof extra.title === 'string') {
      const stageOrder = extra.season === 2 ? extra.tierIndex : extra.id;
      map.set(extra.id, {
        ...extra,
        season: extra.season ?? 1,
        tier: extra.tier ?? getAssignedDifficultyTier(stageOrder),
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.id - b.id);
}

export function getSeasonCases(store: DownloadedContentStore, season: 1 | 2): MysteryCase[] {
  return getAllAvailableCases(store).filter((c) => (c.season ?? 1) === season);
}

export function isValidRemoteCase(candidate: unknown): candidate is MysteryCase {
  if (!candidate || typeof candidate !== 'object') return false;
  const c = candidate as Partial<MysteryCase>;
  return (
    typeof c.id === 'number' &&
    typeof c.title === 'string' &&
    typeof c.narrative === 'string' &&
    typeof c.hiddenTruth === 'string' &&
    Array.isArray(c.clues) &&
    c.clues.length === 5
  );
}

export function applyRemoteContentPayload(
  current: DownloadedContentStore,
  payload: RemoteContentPayload
): { nextStore: DownloadedContentStore; addedCount: number; didUpdate: boolean } {
  if (typeof payload.version !== 'number' || payload.version <= current.version) {
    return { nextStore: current, addedCount: 0, didUpdate: false };
  }

  const validStages = Array.isArray(payload.stages)
    ? payload.stages.filter(isValidRemoteCase)
    : [];

  const mergedExtra = new Map<number, MysteryCase>();
  for (const existing of current.extraCases) {
    mergedExtra.set(existing.id, existing);
  }

  let addedCount = 0;
  for (const stage of validStages) {
    if (!mergedExtra.has(stage.id) && !MYSTERY_CASES.some((b) => b.id === stage.id)) {
      addedCount += 1;
    }
    const stageOrder = stage.season === 2 ? stage.tierIndex : stage.id;
    mergedExtra.set(stage.id, {
      ...stage,
      season: stage.season ?? 1,
      tier: stage.tier ?? getAssignedDifficultyTier(stageOrder),
    });
  }

  const hasSeasonTwoCases = Array.from(mergedExtra.values()).some((c) => c.season === 2);
  const seasonTwoUnlocked =
    current.seasonTwoUnlocked || Boolean(payload.seasonTwoUnlocked) || hasSeasonTwoCases;

  const nextStore: DownloadedContentStore = {
    ...current,
    version: payload.version,
    seasonTwoUnlocked,
    seasonTwoTitle: payload.seasonTwoTitle?.trim() || current.seasonTwoTitle || SEASON_TWO_TITLE,
    announcementLabel:
      payload.announcementLabel?.trim() ||
      (seasonTwoUnlocked ? payload.seasonTwoTitle?.trim() || SEASON_TWO_TITLE : 'پرونده‌های جدید فصل ۱'),
    extraCases: Array.from(mergedExtra.values()),
    simulatedSeasonTwo: false,
  };

  return {
    nextStore,
    addedCount: Math.max(addedCount, validStages.length),
    didUpdate: true,
  };
}

const MANIFEST_ETAG_STORAGE_KEY = 'zavieh_penhan_manifest_etag_v1';

function readManifestEtag(url: string): string | null {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(MANIFEST_ETAG_STORAGE_KEY) : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { url?: string; etag?: string };
    return parsed.url === url && typeof parsed.etag === 'string' ? parsed.etag : null;
  } catch {
    return null;
  }
}

function writeManifestEtag(url: string, etag: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(MANIFEST_ETAG_STORAGE_KEY, JSON.stringify({ url, etag }));
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Silent Background Content Check:
 * Runs on app launch with a strict 4-second timeout.
 * Fails completely silently (zero alerts, zero errors) when URL is empty or offline.
 */
export async function checkRemoteContentUpdate(
  currentStore: DownloadedContentStore,
  overrideUrl?: string,
  fetcher: typeof fetch = fetch
): Promise<{
  updated: boolean;
  store: DownloadedContentStore;
  addedCount: number;
  highlightLabel: string;
}> {
  const url = (overrideUrl ?? CLOUD_CONFIG.REMOTE_CONTENT_UPDATE_URL).trim();
  if (!url) {
    return {
      updated: false,
      store: currentStore,
      addedCount: 0,
      highlightLabel: currentStore.seasonTwoTitle,
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), CLOUD_CONFIG.CONTENT_CHECK_TIMEOUT_MS);

  try {
    // Conditional request: the Worker answers 304 (no body) while the manifest is unchanged.
    const knownEtag = currentStore.version > 1 ? readManifestEtag(url) : null;
    const response = await fetcher(url, {
      method: 'GET',
      headers: knownEtag
        ? { Accept: 'application/json', 'If-None-Match': knownEtag }
        : { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (!response.ok) {
      clearTimeout(timeoutId);
      return {
        updated: false,
        store: currentStore,
        addedCount: 0,
        highlightLabel: currentStore.seasonTwoTitle,
      };
    }

    const payload = (await response.json()) as RemoteContentPayload; // body read is inside the timeout
    clearTimeout(timeoutId);
    const { nextStore, addedCount, didUpdate } = applyRemoteContentPayload(currentStore, payload);
    if (didUpdate) {
      saveDownloadedContent(nextStore);
    }
    const etag = response.headers?.get?.('ETag') ?? null;
    if (etag && nextStore.version >= (Number(payload?.version) || 0)) writeManifestEtag(url, etag);

    return {
      updated: didUpdate,
      store: nextStore,
      addedCount,
      highlightLabel: nextStore.announcementLabel ?? nextStore.seasonTwoTitle,
    };
  } catch {
    clearTimeout(timeoutId);
    // Strict silent offline resilience — zero visible errors
    return {
      updated: false,
      store: currentStore,
      addedCount: 0,
      highlightLabel: currentStore.seasonTwoTitle,
    };
  }
}

export function shouldShowUpdateAnnouncement(
  store: DownloadedContentStore,
  seenVersion: number
): boolean {
  const effectiveSeen = Math.max(store.seenVersion, seenVersion);
  return store.version > effectiveSeen;
}

export function toggleSimulatedSeasonTwoUpdate(
  current: DownloadedContentStore
): { nextStore: DownloadedContentStore; unlocked: boolean } {
  if (current.simulatedSeasonTwo || current.seasonTwoUnlocked) {
    const reverted: DownloadedContentStore = {
      version: BASE_CONTENT_VERSION,
      seenVersion: BASE_CONTENT_VERSION,
      seasonTwoUnlocked: false,
      seasonTwoTitle: SEASON_TWO_TITLE,
      extraCases: current.extraCases.filter((c) => c.season !== 2),
      simulatedSeasonTwo: false,
    };
    return { nextStore: reverted, unlocked: false };
  }

  const nextVersion = Math.max(current.version + 1, 2);
  const nextStore: DownloadedContentStore = {
    version: nextVersion,
    seenVersion: current.seenVersion,
    seasonTwoUnlocked: true,
    seasonTwoTitle: SEASON_TWO_TITLE,
    announcementLabel: SEASON_TWO_TITLE,
    extraCases: [
      ...current.extraCases.filter((c) => c.season !== 2),
      ...SEASON_TWO_SAMPLE_CASES,
    ],
    simulatedSeasonTwo: true,
  };
  return { nextStore, unlocked: true };
}

/**
 * 3-Tier Automatic Player Segmentation Engine:
 * - 'completed' ("تموم‌کرده"): solved EVERY stage currently available in playable content.
 * - 'active_midway' ("وسط‌راهی فعال"): has unsolved stages & active within last 48 hours.
 * - 'inactive_midway' ("وسط‌راهی غایب"): has unsolved stages & inactive for > 48 hours.
 */
export function classifyPlayerSegment(
  allCases: MysteryCase[],
  state: Pick<PlayerState, 'cases' | 'lastActiveAt'>,
  nowMs: number = Date.now(),
  referenceLastActiveAt?: number
): PlayerSegmentId {
  const playableCases = allCases.length > 0 ? allCases : MYSTERY_CASES;
  const allSolved = playableCases.every((c) => Boolean(state.cases[c.id]?.solved));
  if (allSolved) {
    return 'completed';
  }

  const lastSeen = referenceLastActiveAt ?? state.lastActiveAt ?? nowMs;
  const elapsedMs = Math.max(0, nowMs - lastSeen);
  if (elapsedMs > INACTIVE_THRESHOLD_MS) {
    return 'inactive_midway';
  }
  return 'active_midway';
}

export function buildSegmentSnapshot(
  allCases: MysteryCase[],
  state: Pick<PlayerState, 'cases' | 'activeCaseId' | 'lastActiveAt'>,
  contentVersion: number,
  nowMs: number = Date.now(),
  referenceLastActiveAt?: number
): PlayerSegmentSnapshot {
  const segment = classifyPlayerSegment(allCases, state, nowMs, referenceLastActiveAt);
  const activeCase =
    allCases.find((c) => c.id === state.activeCaseId) ??
    allCases.find((c) => !state.cases[c.id]?.solved) ??
    allCases[0];

  return {
    segment,
    labelFa: SEGMENT_LABELS_FA[segment],
    lastActiveAt: nowMs,
    activeCaseTitle: activeCase ? `${activeCase.title}` : 'باران بی‌اثر',
    contentVersion,
    notificationStrategy: SEGMENT_NOTIFICATION_STRATEGY[segment],
  };
}

/**
 * Persists shell-ready segmentation tags cleanly on the device and exposes live updates
 * to any outer mobile shell (Android WebView / Capacitor / Push Notification SDK).
 */
export function persistAndPublishSegmentSnapshot(snapshot: PlayerSegmentSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SEGMENT_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota issues
  }

  const win = window as unknown as {
    __ZAVIEH_SHELL_BRIDGE__?: {
      playerSegment?: PlayerSegmentSnapshot;
      getSegmentSnapshot?: () => PlayerSegmentSnapshot;
    };
    AndroidBridge?: { onSegmentUpdate?: (json: string) => void };
    webkit?: { messageHandlers?: { segmentUpdate?: { postMessage: (payload: PlayerSegmentSnapshot) => void } } };
  };

  win.__ZAVIEH_SHELL_BRIDGE__ = {
    playerSegment: snapshot,
    getSegmentSnapshot: () => snapshot,
  };

  try {
    window.dispatchEvent(new CustomEvent('zavieh:segment-updated', { detail: snapshot }));
  } catch {
    // Ignore CustomEvent failure
  }

  try {
    win.AndroidBridge?.onSegmentUpdate?.(JSON.stringify(snapshot));
    win.webkit?.messageHandlers?.segmentUpdate?.postMessage(snapshot);
  } catch {
    // Ignore native bridge absence
  }
}
