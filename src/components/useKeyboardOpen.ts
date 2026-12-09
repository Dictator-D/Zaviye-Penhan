import { useEffect, useState } from 'react';

/** The viewport must shrink by at least this much (px) to count as an on-screen keyboard. */
const KEYBOARD_MIN_SHRINK_PX = 140;

function isTextInputFocused(): boolean {
  const el = typeof document !== 'undefined' ? document.activeElement : null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'TEXTAREA' || (tag === 'INPUT' && (el as HTMLInputElement).type !== 'button');
}

/**
 * true while the Android soft keyboard is (very likely) open.
 *
 * With windowSoftInputMode=adjustResize the WebView itself shrinks, so window.innerHeight
 * shrinks too and cannot be the reference. Instead we remember the tallest visualViewport
 * height seen at the current width (reset on rotation) and report "open" when a text field
 * is focused AND the viewport is clearly shorter than that. Passive listeners only; one
 * state update per real change.
 */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    const readHeight = () => (vv ? vv.height : window.innerHeight);
    const readWidth = () => (vv ? vv.width : window.innerWidth);
    let baseWidth = readWidth();
    let maxHeight = readHeight();

    const evaluate = () => {
      const w = readWidth();
      const h = readHeight();
      if (Math.abs(w - baseWidth) > 40) {
        // rotation / window resize: new reference
        baseWidth = w;
        maxHeight = h;
      }
      if (h > maxHeight) maxHeight = h;
      const next = isTextInputFocused() && maxHeight - h >= KEYBOARD_MIN_SHRINK_PX;
      setOpen((prev) => (prev === next ? prev : next));
    };

    const onFocusChange = () => window.setTimeout(evaluate, 60);
    vv?.addEventListener('resize', evaluate);
    window.addEventListener('resize', evaluate);
    document.addEventListener('focusin', onFocusChange);
    document.addEventListener('focusout', onFocusChange);
    return () => {
      vv?.removeEventListener('resize', evaluate);
      window.removeEventListener('resize', evaluate);
      document.removeEventListener('focusin', onFocusChange);
      document.removeEventListener('focusout', onFocusChange);
    };
  }, []);

  return open;
}
