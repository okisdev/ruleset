import type { PageDirectory as Directory } from 'atlas-pipeline/formats';
import type { PageNames } from 'atlas-pipeline/page-names';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { directoryStore } from './store.ts';

const { '../../../dist/page/directory.json': readDirectory } = import.meta.glob<Directory>(
  '../../../dist/page/directory.json',
  { import: 'default' },
);
const lists = import.meta.glob<PageNames>('../../../dist/page/names/*.json', { import: 'default' });
const store = directoryStore(readDirectory, (tag) => lists[`../../../dist/page/names/${tag}.json`]);

export const addLanguage = store.add;
export const useDirectory = () => useSyncExternalStore(store.subscribe, store.now);

const letters: [script: RegExp, tags: string[]][] = [
  [/\p{Script=Han}/u, ['zh-Hans', 'zh-Hant', 'ja']],
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, ['ja', 'ja-Hira']],
  [/\p{Script=Hangul}/u, ['ko']],
];
/**
 * Loads the names in the letters of a text that the page does not have yet. One language of a script that finds something
 * is enough, so a reader of Chinese loads no Japanese names for a search in Chinese.
 */
export function useNamesIn(text: string, found: boolean) {
  useDirectory();
  const lacking = letters
    .filter(([script, tags]) => script.test(text) && !(found && tags.some(store.has)))
    .flatMap(([, tags]) => tags)
    .filter(store.lacks)
    .join(' ');
  const [failed, setFailed] = useState<string>();
  /* A text that is typed again asks again. */
  useEffect(() => setFailed(undefined), [text]);
  useEffect(() => {
    if (!lacking || failed === text) return;
    let left = false;
    for (const tag of lacking.split(' ')) store.add(tag).catch(() => left || setFailed(text));
    return () => {
      left = true;
    };
  }, [lacking, failed, text]);
  return {
    pending: Boolean(lacking) && failed !== text,
    failed: Boolean(lacking) && failed === text,
    retry: () => setFailed(undefined),
  };
}
