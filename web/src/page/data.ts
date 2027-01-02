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
export const hasLanguage = store.has;
export const useDirectory = () => useSyncExternalStore(store.subscribe, store.now);

/** The languages of the names in the letters of a text. Chinese names in one script lack what the other one writes. */
const chinese = ['zh-Hans', 'zh-Hant'];
function languagesOf(text: string, found: boolean) {
  const has = (script: string) => new RegExp(`\\p{Script=${script}}`, 'u').test(text);
  return [
    ...(has('Han') && !(found && store.has('ja')) ? chinese : []),
    ...(has('Han') && !found ? ['ja'] : []),
    ...(has('Hira') || has('Kana') ? ['ja', 'ja-Hira'] : []),
    ...(has('Hang') ? ['ko'] : []),
  ];
}
/** Loads the names in the letters of a text that the page does not have yet. Chinese and Japanese stand in for each other once something is found. */
export function useNamesIn(text: string, found: boolean) {
  useDirectory();
  const lacking = [...new Set(languagesOf(text, found))].filter(store.lacks).join(' ');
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
