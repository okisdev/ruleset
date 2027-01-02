import { toast } from '@mokiea/react/toast';
import type { Words } from './words/en.ts';

/** The next copy takes the place of the last one, so that copying in a row does not pile up. */
export const tellCopied = (done: boolean, what: string, words: Words) =>
  toast(done ? words.copied(what) : words.copyFailed, {
    id: 'copy',
    kind: done ? 'success' : 'error',
    duration: done ? 2000 : 4000,
  });

export const tellFailed = (words: Words) => toast(words.failed, { id: 'failed', kind: 'error', duration: 4000 });
