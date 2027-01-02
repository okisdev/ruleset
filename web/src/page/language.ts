import { languageFor } from 'atlas-pipeline/languages';
import { useSyncExternalStore } from 'react';
import { addLanguage } from './data.ts';
import { tellFailed } from './tell.ts';
import type { Words } from './words/en.ts';
import { LANGUAGES } from './words/index.ts';

const KEY = 'language';
const read = (tag: string) => {
  try {
    return languageFor(tag);
  } catch {
    return undefined;
  }
};

/** Compares language and script, so that `zh-HK` and `zh-Hant-TW` read the same words. */
export function match(tags: readonly string[]): Words {
  for (const tag of tags) {
    const found = LANGUAGES.find(({ tag: own }) => read(own) === read(tag));
    if (found) return found;
  }
  return LANGUAGES[0];
}

function saved() {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

let chosen = saved();
let words: Words;
const listeners = new Set<() => void>();

function apply(next: Words) {
  words = next;
  document.documentElement.lang = words.tag;
  document.querySelector('meta[name="description"]')?.setAttribute('content', words.description);
  void words.fonts?.();
  listeners.forEach((listener) => listener());
}
const names = (next: Words) => addLanguage(languageFor(next.tag));

let turn = 0;
/** Keeps the old language until the names of the next one are there. The last choice wins, and one that fails changes nothing. */
async function change(next: Words) {
  const own = ++turn;
  try {
    await names(next);
  } catch (error) {
    if (own === turn) throw error;
  }
  if (own !== turn) return false;
  apply(next);
  return true;
}

apply(match(chosen ? [chosen] : navigator.languages));
names(words!).catch(() => tellFailed(words));
addEventListener('languagechange', () => {
  if (!chosen) change(match(navigator.languages)).catch(() => undefined);
});

export async function choose(tag: string) {
  if (!(await change(match([tag])))) return;
  chosen = tag;
  try {
    localStorage.setItem(KEY, tag);
  } catch {
    /* The choice still holds until the page closes. */
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useWords = () => useSyncExternalStore(subscribe, () => words);
