import { request } from '@okisdev/foundation';
import type { Journey } from 'atlas-pipeline/transport/plan';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlanQuery } from '../../transport/planner.ts';
import { type Asked, useAsked } from '../address.tsx';

/** Loads what a key stands for, and forgets it when the key changes. */
export function useLoaded<T>(key: string | undefined, load: () => Promise<T>): Asked<T> {
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  });
  const read = useCallback(() => Promise.resolve().then(() => latest.current()), []);
  return useAsked(key, read);
}

/** The time, for a page that counts the minutes. */
export function useNow(active: boolean) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const refresh = () => tick(Date.now());
    refresh();
    const timer = setInterval(refresh, 15_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** Holds a value back until it has been the same for a moment, for what a pointer only passes over. */
export function useSettled<T>(value: T, pause: number) {
  const [settled, settle] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => settle(value), pause);
    return () => clearTimeout(timer);
  }, [value, pause]);
  return settled;
}

async function answerOf<T extends { updated: number }>(path: string, signal: AbortSignal, oldest: number) {
  const answer = await request(new URL(path, location.origin), {
    signal,
    within: 8000,
    redirects: 'refuse',
    limit: 256 * 1024,
  });
  const value = answer.json() as T;
  return answer.status === 200 && Math.abs(Date.now() - value.updated) <= oldest ? value : undefined;
}

/** Asks feeds again after their answers while the page is visible. An answer that is too old counts as none. */
export function useFeeds<T extends { updated: number }>(paths: string[], interval: number, oldest: number) {
  const key = paths.join(' ');
  const [attempt, retry] = useState(0);
  const [state, set] = useState<{ key: string; values: (T | undefined)[] }>();
  useEffect(() => {
    if (!key) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: AbortController | undefined;
    const refresh = async () => {
      clearTimeout(timer);
      current?.abort();
      if (document.hidden) return;
      const control = new AbortController();
      current = control;
      /* A feed that does not answer leaves the page with its timetable. */
      const values = await Promise.all(
        key.split(' ').map((path) => answerOf<T>(path, control.signal, oldest).catch(() => undefined)),
      );
      if (control.signal.aborted) return;
      set({ key, values });
      timer = setTimeout(() => void refresh(), interval);
    };
    const begin = () => {
      set(undefined);
      void refresh();
    };
    begin();
    document.addEventListener('visibilitychange', begin);
    return () => {
      clearTimeout(timer);
      current?.abort();
      document.removeEventListener('visibilitychange', begin);
    };
  }, [key, interval, oldest, attempt]);
  const own = key && state?.key === key ? state : undefined;
  return { values: own?.values, failed: !!own && !own.values.some(Boolean), retry: () => retry((i) => i + 1) };
}
export function useFeed<T extends { updated: number }>(path: string | undefined, interval: number, oldest: number) {
  const { values, ...rest } = useFeeds<T>(path ? [path] : [], interval, oldest);
  return { ...rest, value: values?.[0] };
}

const patience = 20_000;
let planner: Worker | undefined;
/** One worker plans one trip at a time. It goes when nobody waits for its answer, and keeps the network otherwise. */
function planned(query: string, signal: AbortSignal) {
  return new Promise<Journey[]>((resolve, reject) => {
    const worker = (planner ??= new Worker(new URL('../../transport/planner.ts', import.meta.url), { type: 'module' }));
    const stop = () => {
      worker.terminate();
      if (planner === worker) planner = undefined;
      reject(new Error('No answer'));
    };
    const timeout = setTimeout(stop, patience);
    signal.addEventListener('abort', stop);
    const finish = (journeys: Journey[] | null) => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', stop);
      if (journeys) resolve(journeys);
      else stop();
    };
    worker.onmessage = ({ data }) => finish(data);
    worker.onerror = () => finish(null);
    worker.postMessage(JSON.parse(query));
  });
}
export function useJourneys(query: PlanQuery | undefined): Asked<Journey[]> {
  const key = query && JSON.stringify(query);
  const [attempt, retry] = useState(0);
  const [state, set] = useState<{ key: string; value?: Journey[] }>();
  useEffect(() => {
    if (!key) return;
    const control = new AbortController();
    planned(key, control.signal).then(
      (value) => control.signal.aborted || set({ key, value }),
      () => control.signal.aborted || set({ key }),
    );
    return () => control.abort();
  }, [key, attempt]);
  const own = state?.key === key ? state : undefined;
  return {
    value: own?.value,
    failed: !!own && !own.value,
    retry: () => {
      set(undefined);
      retry((i) => i + 1);
    },
  };
}
