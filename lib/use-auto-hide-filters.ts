'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Open/closed state for a filter panel that tucks itself away once filters are
 * applied, so the table below gets the screen back — on a phone the filters
 * alone can fill the viewport.
 *
 * The panel closes after `delay` ms of no activity, and only while at least one
 * filter is applied (closing an empty panel would just hide the controls).
 * "Activity" is anything that means the person is still working the filters:
 *
 *  - the pointer resting anywhere over the filter area
 *  - a dropdown open inside it (any `aria-expanded="true"` control)
 *  - a text, date or number field inside the panel holding focus — a native
 *    date picker cannot be detected any other way
 *  - `blocked`, for things outside the area such as a filter dialog
 *  - a filter value changing, reported by calling `poke()`
 *
 * Focus resting on a button is deliberately NOT activity: after a click the
 * button keeps focus indefinitely, and the panel would then never close.
 *
 * Auto-hide can be switched off; that choice is remembered per browser under
 * `storageKey`, guarded like every storage access (private mode, blocked site
 * data), in which case it simply defaults to on.
 */
export function useAutoHideFilters({
  hasApplied,
  blocked = false,
  delay = 2000,
  storageKey,
}: {
  hasApplied: boolean;
  blocked?: boolean;
  delay?: number;
  storageKey: string;
}) {
  const [open, setOpenState] = useState(true);
  const [autoHide, setAutoHideState] = useState(true);
  const [hovering, setHovering] = useState(false);
  const [tick, setTick] = useState(0);
  const areaRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(storageKey) === 'off') setAutoHideState(false);
    } catch { /* storage unavailable — auto-hide stays on */ }
  }, [storageKey]);

  const setAutoHide = useCallback((on: boolean) => {
    setAutoHideState(on);
    try {
      if (on) window.localStorage.removeItem(storageKey);
      else window.localStorage.setItem(storageKey, 'off');
    } catch { /* not remembered, still applied for this visit */ }
  }, [storageKey]);

  /** Restarts the inactivity countdown. */
  const poke = useCallback(() => setTick((t) => t + 1), []);

  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    setTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!open || !autoHide || !hasApplied || hovering || blocked) return;
    const timer = window.setTimeout(() => {
      const area = areaRef.current;
      const panel = panelRef.current;
      const active = document.activeElement;
      const dropdownOpen = !!area?.querySelector('[aria-expanded="true"]:not([data-filters-toggle])');
      const typing =
        !!panel && !!active && panel.contains(active) &&
        (active.tagName === 'INPUT' || active.tagName === 'SELECT' || active.tagName === 'TEXTAREA');
      if (dropdownOpen || typing) { setTick((t) => t + 1); return; }
      setOpenState(false);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [open, autoHide, hasApplied, hovering, blocked, delay, tick]);

  /** Spread onto the element wrapping the toolbar and the panel. */
  const areaProps = {
    ref: areaRef,
    onPointerEnter: () => setHovering(true),
    onPointerLeave: () => { setHovering(false); poke(); },
    onKeyDown: poke,
  };

  return { open, setOpen, autoHide, setAutoHide, poke, areaProps, panelRef };
}
