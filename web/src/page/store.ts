import type { PageDirectory as Directory } from 'atlas-pipeline/formats';
import { addNames, type PageNames } from 'atlas-pipeline/page-names';
import { again } from './again.ts';

export interface Loaded {
  directory?: Directory;
  failed?: true;
}
type Read<T> = () => Promise<T>;

/** Holds the directory with the names of each language that someone asked for. A new object stands for every language that joins. */
export function directoryStore(
  readDirectory: Read<Directory>,
  readerOf: (tag: string) => Read<PageNames> | undefined,
  waits?: number[],
) {
  let state: Loaded = {};
  const listeners = new Set<() => void>();
  const publish = (next: Loaded) => {
    state = next;
    listeners.forEach((listener) => listener());
  };

  /** Asks once for each part, and again for one that failed. */
  const asked = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, read: Read<T>): Promise<T> => {
    let known = asked.get(key) as Promise<T> | undefined;
    if (!known) {
      known = again(read, waits);
      asked.set(key, known);
      known.catch(() => asked.delete(key));
    }
    return known;
  };

  const added = new Set<string>();
  /** Loads the directory and what a language calls everything in it. Without that file the directory still stands. */
  async function add(tag: string): Promise<void> {
    const read = readerOf(tag);
    const names = read && once(tag, read);
    names?.catch(() => undefined);
    let directory: Directory;
    try {
      directory = await once('directory', readDirectory);
    } catch (error) {
      if (!state.directory) publish({ failed: true });
      throw error;
    }
    try {
      const list = await names;
      if (!list || added.has(tag)) return;
      addNames(directory, tag, list);
      added.add(tag);
      publish({ directory: { ...directory } });
    } finally {
      if (!state.directory) publish({ directory: { ...directory } });
    }
  }
  return {
    add,
    has: (tag: string) => added.has(tag),
    /** A language without a file has all of its names in the directory, as English does. */
    lacks: (tag: string) => Boolean(readerOf(tag)) && !added.has(tag),
    now: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
