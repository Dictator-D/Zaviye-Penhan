import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

/** Distance from the bottom (px) within which the reader counts as "following" the chat. */
const PIN_THRESHOLD_PX = 56;

/**
 * Keeps an overflow chat scroller anchored to its newest message — only while the reader
 * is already at the bottom — without the jumps of `scrollIntoView`.
 *
 * Replaces `feedEndRef.scrollIntoView({ behavior: 'smooth' })`, which
 *  - also scrolled every scrollable ANCESTOR (the app frame / document), so the whole
 *    screen jumped, worst with the Android keyboard open (windowSoftInputMode=adjustResize);
 *  - ran a smooth scroll while spring animations were still changing the content height,
 *    so the target moved mid-scroll and the last bubble ended half hidden;
 *  - yanked a reader who had scrolled up back to the bottom on every update.
 *
 * Here: one rAF-batched `scrollTop` write per frame (no layout thrash: read+write in the
 * same frame, once), triggered by ResizeObserver on the content and the viewport (keyboard
 * open/close, a hint appearing, the thinking dots), and only when pinned. The first paint
 * starts at the bottom (layout effect) so opening a long case never animates from the top.
 */
export function useChatAutoScroll<S extends HTMLElement, C extends HTMLElement>() {
  const scrollerRef = useRef<S | null>(null);
  const contentRef = useRef<C | null>(null);
  const pinnedRef = useRef(true);
  const rafRef = useRef(0);

  const scheduleScrollToBottom = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const el = scrollerRef.current;
      if (!el || !pinnedRef.current) return;
      const target = el.scrollHeight - el.clientHeight;
      if (target - el.scrollTop > 1) el.scrollTop = target;
    });
  }, []);

  /** Call when the player sends a message: follow the conversation again. */
  const pinToBottom = useCallback(() => {
    pinnedRef.current = true;
    scheduleScrollToBottom();
  }, [scheduleScrollToBottom]);

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;

    const onScroll = () => {
      pinnedRef.current = el.scrollHeight - el.clientHeight - el.scrollTop <= PIN_THRESHOLD_PX;
    };
    el.addEventListener('scroll', onScroll, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        if (pinnedRef.current) scheduleScrollToBottom();
      });
      ro.observe(el);
      if (contentRef.current) ro.observe(contentRef.current);
    }

    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    const onViewport = () => {
      if (pinnedRef.current) scheduleScrollToBottom();
    };
    vv?.addEventListener('resize', onViewport);

    return () => {
      el.removeEventListener('scroll', onScroll);
      ro?.disconnect();
      vv?.removeEventListener('resize', onViewport);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    };
  }, [scheduleScrollToBottom]);

  return { scrollerRef, contentRef, pinToBottom, scheduleScrollToBottom };
}
