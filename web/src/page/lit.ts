import { useSyncExternalStore } from 'react';
import type { Point } from 'atlas-pipeline/transport/model';

/** What the reader points at, in a row of the panel or on the map. The other one shows it too. */
export interface Lit {
  /** A kind and an ID, such as `line sg-bus-970` or `place hk-adm`. */
  key: string;
  /** Which way the line goes. */
  pattern?: string;
  at?: Point;
  map?: boolean;
}

/** The pointer comes before what an open row keeps lit. */
let pointed: Lit | undefined;
let kept: Lit | undefined;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const same = (a?: Lit, b?: Lit) => a?.key === b?.key && a?.pattern === b?.pattern && a?.map === b?.map;

export const litNow = () => pointed ?? kept;
export const useLit = () => useSyncExternalStore(subscribe, litNow);
/** Whether a row is about what is lit. A line on the map is lit in both of its directions. */
export const useIsLit = (own?: Lit) =>
  useSyncExternalStore(subscribe, () => {
    const lit = litNow();
    return !!own && lit?.key === own.key && (!lit.pattern || !own.pattern || lit.pattern === own.pattern);
  });

export function light(next: Lit | undefined) {
  if (same(pointed, next)) return;
  pointed = next;
  notify();
}
/** Keeps something lit until `undefined` takes its place. */
export function keep(next: Lit | undefined) {
  if (same(kept, next)) return;
  kept = next;
  notify();
}
