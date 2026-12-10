import { useEffect, useRef } from 'react';

/**
 * 1.3.3: while `active`, the Android back button calls `onBack` (closes the dialog / leaves the screen)
 * instead of Capacitor's default (history back / exit). The listener is removed as soon as it is inactive,
 * so the rest of the app keeps its existing back behaviour.
 */
export function useAndroidBack(onBack: () => void, active = true): void {
  const ref = useRef(onBack);
  ref.current = onBack;
  useEffect(() => {
    if (!active) return;
    let remove: (() => void) | null = null;
    let cancelled = false;
    import('@capacitor/core')
      .then(async ({ Capacitor }) => {
        if (!Capacitor.isNativePlatform() || cancelled) return;
        const { App: CapApp } = await import('@capacitor/app');
        const handle = await CapApp.addListener('backButton', () => ref.current());
        if (cancelled) handle.remove();
        else remove = () => handle.remove();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      remove?.();
    };
  }, [active]);
}
