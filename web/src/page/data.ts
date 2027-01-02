import type { PageDirectory as Directory } from 'atlas-pipeline/formats';
import { addNames, type PageNames } from 'atlas-pipeline/page-names';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { again } from './again.ts';

const { '../../../dist/page/directory.json': readDirectory } = import.meta.glob<Directory>(
  '../../../dist/page/directory.json',
  { import: 'default' },
);
const lists = import.meta.glob<PageNames>('../../../dist/page/names/*.json', { import: 'default' });
/** How to read the names in a language, unless the directory has all of them. */
const readerOf = (tag: string) => lists[`../../../dist/page/names/${tag}.json`];

/** The directory with the names of each language that someone asked for. A new one stands for every language that joins. */
let state: { directory?: Directory; failed?: true } = {};
const listeners = new Set<() => void>();
function publish(next: typeof state) {
  state = next;
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useDirectory = () => useSyncExternalStore(subscribe, () => state);

/** Asks once for each part, and again for one that failed. */
const asked = new Map<string, Promise<unknown>>();
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  let known = asked.get(key) as Promise<T> | undefined;
  if (!known) {
    known = again(load);
    asked.set(key, known);
    known.catch(() => asked.delete(key));
  }
  return known;
}

const added = new Set<string>();
/** Loads the directory and what some languages call everything in it. English is always there. */
export async function addLanguages(tags: readonly string[]): Promise<void> {
  const listed = tags.filter(readerOf);
  try {
    const [directory, ...names] = await Promise.all([
      once('directory', readDirectory),
      ...listed.map((tag) => once(tag, readerOf(tag))),
    ]);
    const fresh = listed.filter((tag) => !added.has(tag));
    if (state.directory && !fresh.length) return;
    for (const tag of fresh) {
      addNames(directory, tag, names[listed.indexOf(tag)]);
      added.add(tag);
    }
    publish({ directory: { ...directory } });
  } catch (error) {
    if (!state.directory) publish({ failed: true });
    throw error;
  }
}

const letters: [script: RegExp, tags: string[]][] = [
  [/\p{Script=Han}/u, ['zh-Hans', 'zh-Hant', 'ja']],
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, ['ja', 'ja-Hira']],
  [/\p{Script=Hangul}/u, ['ko']],
];
/** Loads the names in the letters of a text, which a reader of another language does not have yet. */
export function useNamesIn(text: string) {
  const { directory } = useDirectory();
  const lacking = letters
    .flatMap(([script, tags]) => (script.test(text) ? tags : []))
    .filter((tag) => readerOf(tag) && !added.has(tag))
    .join(' ');
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    if (!directory || !lacking || failed === lacking) return;
    let left = false;
    addLanguages(lacking.split(' ')).catch(() => left || setFailed(lacking));
    return () => {
      left = true;
    };
  }, [directory, lacking, failed]);
  return {
    pending: Boolean(lacking) && failed !== lacking,
    failed: Boolean(lacking) && failed === lacking,
    retry: () => setFailed(undefined),
  };
}
