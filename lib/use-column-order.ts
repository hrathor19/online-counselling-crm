'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A user's own column order for a table, saved to their account.
 *
 * The server (`/api/users/me/preferences/<key>`) is the source of truth, so
 * the order follows the person to any browser or device. A copy is kept in
 * localStorage only so the table opens in the saved order at once instead of
 * flashing the default while the request is in flight.
 *
 * A saved order is always reconciled against the table's current columns: a
 * column that no longer exists is dropped, and a column added after the order
 * was saved appears next to its neighbour from the default order rather than
 * vanishing or being dumped at the end.
 */
export function normalizeOrder(saved: unknown, defaults: readonly string[]): string[] {
  if (!Array.isArray(saved)) return [...defaults];
  const known = new Set(defaults);
  const result: string[] = [];
  for (const id of saved) {
    if (typeof id === 'string' && known.has(id) && !result.includes(id)) result.push(id);
  }
  defaults.forEach((id, i) => {
    if (result.includes(id)) return;
    // Insert after the closest earlier default column that is present.
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = result.indexOf(defaults[j]);
      if (k !== -1) { at = k + 1; break; }
    }
    result.splice(at, 0, id);
  });
  return result;
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

function readCache(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function writeCache(key: string, value: string[] | null) {
  try {
    if (value) window.localStorage.setItem(key, JSON.stringify(value));
    else window.localStorage.removeItem(key);
  } catch {
    /* private mode or storage full: the server copy still holds it */
  }
}

export function useColumnOrder(
  prefKey: string,
  defaults: readonly string[],
  userId: string | undefined,
  onSaveError?: () => void,
) {
  const [order, setOrder] = useState<string[]>(() => [...defaults]);
  const cacheKey = userId ? `col-order:${prefKey}:${userId}` : null;
  // Set once the user rearranges anything, so a slow server response cannot
  // overwrite a change they have just made.
  const touched = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const defaultsRef = useRef(defaults);
  defaultsRef.current = defaults;
  const onErrorRef = useRef(onSaveError);
  onErrorRef.current = onSaveError;

  // Load: cached copy first, then the account's saved order.
  useEffect(() => {
    if (!userId || !cacheKey) return;
    touched.current = false;
    const cached = readCache(cacheKey);
    if (cached) setOrder(normalizeOrder(cached, defaultsRef.current));

    let cancelled = false;
    fetch(`/api/users/me/preferences/${prefKey}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((json: { value: unknown }) => {
        if (cancelled || touched.current) return;
        const next = normalizeOrder(json.value, defaultsRef.current);
        setOrder((prev) => (same(prev, next) ? prev : next));
        writeCache(cacheKey, json.value ? next : null);
      })
      .catch(() => { /* keep the cached or default order */ });
    return () => { cancelled = true; };
  }, [prefKey, userId, cacheKey]);

  const pending = useRef<string[] | null>(null);
  const flush = useCallback(() => {
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    const value = pending.current;
    if (!value) return;
    pending.current = null;
    fetch(`/api/users/me/preferences/${prefKey}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value }),
      // Lets the request finish even if the user has just navigated away.
      keepalive: true,
    })
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); })
      .catch(() => onErrorRef.current?.());
  }, [prefKey]);

  // A save still waiting on its debounce is sent, not dropped, when the page
  // is left straight after a drag.
  useEffect(() => flush, [flush]);

  const persist = useCallback((next: string[]) => {
    touched.current = true;
    if (cacheKey) writeCache(cacheKey, next);
    pending.current = next;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, 400);
  }, [cacheKey, flush]);

  const update = useCallback((fn: (prev: string[]) => string[]) => {
    setOrder((prev) => {
      const next = fn(prev);
      if (same(prev, next)) return prev;
      persist(next);
      return next;
    });
  }, [persist]);

  /** Moves `id` to sit just before or after `targetId`. */
  const moveTo = useCallback((id: string, targetId: string, side: 'before' | 'after') => {
    if (id === targetId) return;
    update((prev) => {
      const without = prev.filter((c) => c !== id);
      const t = without.indexOf(targetId);
      if (t === -1 || !prev.includes(id)) return prev;
      without.splice(side === 'before' ? t : t + 1, 0, id);
      return without;
    });
  }, [update]);

  /** Moves `id` one place left (-1) or right (+1). */
  const moveBy = useCallback((id: string, delta: -1 | 1) => {
    update((prev) => {
      const i = prev.indexOf(id);
      const j = i + delta;
      if (i === -1 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }, [update]);

  const reset = useCallback(() => {
    touched.current = true;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    pending.current = null;
    setOrder([...defaultsRef.current]);
    if (cacheKey) writeCache(cacheKey, null);
    fetch(`/api/users/me/preferences/${prefKey}`, { method: 'DELETE' })
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); })
      .catch(() => onErrorRef.current?.());
  }, [cacheKey, prefKey]);

  const isCustom = !same(order, defaults);
  return { order, moveTo, moveBy, reset, isCustom };
}
