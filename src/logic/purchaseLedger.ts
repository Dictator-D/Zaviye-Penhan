/**
 * 1.3.3: exactly-once crediting of Myket purchases on this device.
 *
 * Every purchase token whose coins were added locally is remembered (newest last, capped). A receipt
 * that shows up again (native re-delivery after a kill, a flush after reopen, the same token from the
 * live flow and the adoption at the same time) is never paid twice. The server keeps its own ledger
 * (myket_purchases.purchase_token is unique), this is the device-side half.
 */
export const CREDITED_TOKENS_MAX = 300;

export function hasCreditedToken(list: readonly string[], token: string): boolean {
  return Boolean(token) && list.includes(token);
}

export function addCreditedToken(list: readonly string[], token: string): string[] {
  if (!token || list.includes(token)) return [...list];
  const next = [...list, token];
  return next.length > CREDITED_TOKENS_MAX ? next.slice(next.length - CREDITED_TOKENS_MAX) : next;
}

export interface PendingNativeReceipt {
  token: string;
  sku: string;
  originalJson: string;
  signature: string;
}

export interface AdoptionPlan {
  /** new receipts to put in the JS queue as uncredited (a flush verifies + credits them once) */
  toQueue: PendingNativeReceipt[];
  /** native copies that can be dropped (adopted now, already queued, already credited, or junk) */
  toAck: string[];
}

/**
 * What to do with receipts the native shell persisted before consuming them.
 * `skip` = tokens being answered by the live purchase flow right now (left alone, acked by that flow).
 */
export function planNativeAdoption(
  pending: readonly PendingNativeReceipt[],
  queuedTokens: readonly string[],
  creditedTokens: readonly string[],
  knownSkus: readonly string[],
  skip: readonly string[] = []
): AdoptionPlan {
  const toQueue: PendingNativeReceipt[] = [];
  const toAck: string[] = [];
  const seen = new Set<string>();
  for (const p of pending) {
    const token = typeof p?.token === 'string' ? p.token : '';
    if (!token || seen.has(token) || skip.includes(token)) continue;
    seen.add(token);
    const valid =
      knownSkus.includes(p.sku) && typeof p.originalJson === 'string' && p.originalJson.length > 0 &&
      typeof p.signature === 'string' && p.signature.length > 0;
    if (!valid || queuedTokens.includes(token) || creditedTokens.includes(token)) {
      toAck.push(token);
      continue;
    }
    toQueue.push({ token, sku: p.sku, originalJson: p.originalJson, signature: p.signature });
    toAck.push(token);
  }
  return { toQueue, toAck };
}

/**
 * Shop rewarded videos: the number already watched today, synced with the server's remaining count.
 * Only ever moves up (a stale or missing server answer never gives extra videos back).
 */
export function syncedVideosWatched(localWatched: number, max: number, serverRemaining: number | null): number {
  const local = Math.max(0, Math.min(max, Math.floor(Number(localWatched) || 0)));
  if (serverRemaining === null || !Number.isFinite(serverRemaining)) return local;
  const fromServer = max - Math.max(0, Math.min(max, Math.floor(serverRemaining)));
  return Math.max(local, fromServer);
}
