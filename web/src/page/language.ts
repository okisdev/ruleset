import { languageFor } from 'atlas-pipeline/languages';
import { useSyncExternalStore } from 'react';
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

function apply() {
  words = match(chosen ? [chosen] : navigator.languages);
  document.documentElement.lang = words.tag;
  document.querySelector('meta[name="description"]')?.setAttribute('content', words.description);
  void words.fonts?.();
  listeners.forEach((listener) => listener());
}
apply();
addEventListener('languagechange', apply);

export function choose(tag: string) {
  chosen = tag;
  try {
    localStorage.setItem(KEY, tag);
  } catch {
    /* The choice still holds until the page closes. */
  }
  apply();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useWords = () => useSyncExternalStore(subscribe, () => words);
