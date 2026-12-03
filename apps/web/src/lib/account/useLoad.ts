'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isApiError } from './api';
import { errorMessage, isForbidden } from './view';

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  /** 403/404 from the server: the page shows the denied state. */
  denied: boolean;
  loading: boolean;
  reload: () => Promise<void>;
  setData: (fn: (prev: T | null) => T | null) => void;
}

/**
 * One fetch when the component mounts (or `key` changes), plus manual
 * reloads. No timers, no refetch on focus or visibility. A result that
 * arrives after unmount is dropped.
 */
export function useLoad<T>(load: (() => Promise<T>) | null, key: string): Loaded<T> {
  const [data, setDataState] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [loading, setLoading] = useState(load !== null);
  const alive = useRef(true);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    const fn = loadRef.current;
    if (!fn) return;
    setLoading(true);
    setError(null);
    try {
      const d = await fn();
      if (alive.current) setDataState(d);
    } catch (e) {
      if (!alive.current) return;
      if (isForbidden(e)) setDenied(true);
      else if (!isApiError(e, 'UNAUTHORIZED')) {
        setError(errorMessage(e));
      }
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void reload();
    return () => {
      alive.current = false;
    };
  }, [reload, key]);

  const setData = useCallback((fn: (prev: T | null) => T | null) => setDataState(fn), []);
  return { data, error, denied, loading, reload, setData };
}

export interface Paged<T> {
  items: T[] | null;
  nextCursor: string | null;
  error: string | null;
  denied: boolean;
  loadingMore: boolean;
  loadMore: () => Promise<void>;
  reload: () => Promise<void>;
  setItems: (fn: (prev: T[]) => T[]) => void;
}

/**
 * Cursor list (50 per page on the server): the first page when mounted and
 * `start` is true, further pages only on "Load more". Rows stay in memory
 * only while the panel is mounted.
 */
export function usePaged<T>(
  loadPage: (cursor: string | null) => Promise<{ items: T[]; nextCursor: string | null }>,
  key: string,
  start = true,
): Paged<T> {
  const first = useLoad(start ? () => loadPage(null) : null, `${key}:${start}`);
  const [more, setMore] = useState<{ items: T[]; nextCursor: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const loadRef = useRef(loadPage);
  loadRef.current = loadPage;

  const base = first.data;
  const items = base ? [...base.items, ...(more?.items ?? [])] : null;
  const nextCursor = more ? more.nextCursor : (base?.nextCursor ?? null);

  const loadMore = useCallback(async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await loadRef.current(nextCursor);
      setMore((prev) => ({ items: [...(prev?.items ?? []), ...page.items], nextCursor: page.nextCursor }));
    } catch (e) {
      if (!isApiError(e, 'UNAUTHORIZED')) setMoreError(errorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor]);

  const { reload: reloadFirst, setData } = first;
  const reload = useCallback(async () => {
    setMore(null);
    await reloadFirst();
  }, [reloadFirst]);

  const setItems = useCallback(
    (fn: (prev: T[]) => T[]) => {
      // Edits apply to the merged list: fold extra pages into the first one.
      setData((prev) => (prev ? { ...prev, items: fn([...prev.items, ...(more?.items ?? [])]) } : prev));
      setMore((m) => (m ? { items: [], nextCursor: m.nextCursor } : m));
    },
    [setData, more],
  );

  return {
    items,
    nextCursor,
    error: first.error ?? moreError,
    denied: first.denied,
    loadingMore,
    loadMore,
    reload,
    setItems,
  };
}
