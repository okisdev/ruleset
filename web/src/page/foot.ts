import { useSyncExternalStore } from 'react';

/** How much of the window the panel takes. The reader folds it to its head, or drags it to a height of their own. */
export interface Foot {
  folded: boolean;
  /** The most that the card may take, once the reader has dragged it. */
  most?: number;
  /** It follows the pointer right now. */
  held: boolean;
}

/** What the panel has besides its card: the field below, the grip above and the space under it. */
const AROUND = 86;
const HEAD = 58;
const LEAST = 280;
/** A phone has one column, so its card may take more of the height. */
const PHONE = 760;
const SKY = 72;
/** A card that is dragged below this folds. */
export const FOLDS = 110;

export type Room = Pick<Window, 'innerWidth' | 'innerHeight'>;
/** The most that the card takes in a window. What does not fit scrolls. */
export function mostOf({ most }: Pick<Foot, 'most'>, { innerWidth, innerHeight }: Room) {
  const share = Math.max(LEAST, innerHeight * (innerWidth < PHONE ? 0.5 : 0.42) - AROUND + 24);
  return Math.round(Math.max(FOLDS, Math.min(most ?? share, innerHeight - SKY - AROUND)));
}
/** What the panel covers of the window from its lower edge. */
export const coveredBy = (foot: Foot, room: Room) => AROUND + (foot.folded ? HEAD : mostOf(foot, room));

let now: Foot = { folded: false, held: false };
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const resized = () => {
  now = { ...now };
  notify();
};
const subscribe = (listener: () => void) => {
  if (!listeners.size) addEventListener('resize', resized);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) removeEventListener('resize', resized);
  };
};
export const footNow = () => now;
export const useFoot = () => useSyncExternalStore(subscribe, footNow);
export function setFoot(next: Partial<Foot>) {
  now = { ...now, ...next };
  notify();
}
