import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type GateDecision,
  readSoftDismissed,
  shouldShowSoft,
  writeSoftDismissed,
} from '../logic/forceUpdate';
import {
  buildTimeVersionCode,
  cachedGateDecision,
  checkAppVersionGate,
  getRunningVersionCode,
} from '../services/appVersionGate';
import { openStorePage } from '../native/androidBridges';

/** Re-check on app resume at most this often (faster while blocked, so an un-block lands quickly). */
const RESUME_THROTTLE_MS = 15 * 60 * 1000;
const RESUME_THROTTLE_BLOCKED_MS = 60 * 1000;

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Startup + resume check of the server update gate. Never blocks on a failed fetch
 * (src/logic/forceUpdate.ts → resolveGateDecision).
 */
export function useAppVersionGate() {
  const [decision, setDecision] = useState<GateDecision>(() =>
    cachedGateDecision(buildTimeVersionCode(), storage())
  );
  const [softDismissedFor, setSoftDismissedFor] = useState<number | null>(() => readSoftDismissed(storage()));
  const lastCheckRef = useRef(0);
  const inFlightRef = useRef(false);
  const decisionRef = useRef(decision);
  decisionRef.current = decision;

  const runCheck = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    lastCheckRef.current = Date.now();
    try {
      const current = await getRunningVersionCode();
      const next = await checkAppVersionGate({ current, storage: storage() });
      setDecision(next);
    } catch {
      // fail open: keep whatever we had (only a fresh cached hard gate can be showing)
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    runCheck();
    const maybeRecheck = () => {
      const throttle = decisionRef.current.kind === 'hard' ? RESUME_THROTTLE_BLOCKED_MS : RESUME_THROTTLE_MS;
      if (Date.now() - lastCheckRef.current >= throttle) runCheck();
    };
    const onVisibility = () => {
      if (!document.hidden) maybeRecheck();
    };
    document.addEventListener('visibilitychange', onVisibility);
    let removeAppState: (() => void) | null = null;
    let cancelled = false;
    import('@capacitor/core')
      .then(async ({ Capacitor }) => {
        if (!Capacitor.isNativePlatform() || cancelled) return;
        const { App: CapApp } = await import('@capacitor/app');
        const handle = await CapApp.addListener('appStateChange', ({ isActive }) => {
          if (isActive) maybeRecheck();
        });
        if (cancelled) handle.remove();
        else removeAppState = () => handle.remove();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      removeAppState?.();
    };
  }, [runCheck]);

  const dismissSoft = useCallback(() => {
    const v = decisionRef.current.config?.latestVersionCode;
    if (!v) return;
    writeSoftDismissed(storage(), v);
    setSoftDismissedFor(v);
  }, []);

  const openStore = useCallback(() => {
    const cfg = decisionRef.current.config;
    if (!cfg) return;
    openStorePage(cfg.storeDeepLink, cfg.storeUrl).catch(() => {});
  }, []);

  const variant: 'hard' | 'soft' | null =
    decision.kind === 'hard' && decision.config
      ? 'hard'
      : shouldShowSoft(decision, softDismissedFor)
        ? 'soft'
        : null;

  return { variant, config: decision.config, dismissSoft, openStore };
}
