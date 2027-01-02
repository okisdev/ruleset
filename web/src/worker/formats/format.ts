import type { Answer } from '@okisdev/foundation';
import type { LiveBoard, LiveStatus, LiveTrains } from 'atlas-pipeline/transport/live';

/** How to ask one kind of feed and read its answer. The keys are codes of the network that asks. */
export interface Format {
  /** How long the edge gives the same answer, in seconds. */
  seconds: number;
  source: (keys: string[]) => string;
  /** Throws when the answer is not what the feed promises, or too old to show. */
  read: (answer: Answer, keys: string[], now: number) => LiveBoard | LiveTrains | LiveStatus;
}

export const wordsOf = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 600) : '');

export function recordOf(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid record');
  return value as Record<string, unknown>;
}

export function listOf(value: unknown, most = Infinity): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length > most) throw new Error('Invalid list');
  return value.map(recordOf);
}

/** A time without an offset, as both feeds of Hong Kong write it. */
export const hongKongTime = (value: unknown) =>
  typeof value === 'string' && /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(value)
    ? Date.parse(`${value.replace(' ', 'T')}+08:00`)
    : NaN;

/** What a source says in English and in traditional Chinese, or nothing when it says nothing. */
export const titlesOf = (english: unknown, chinese: unknown) => {
  const [en, traditional] = [wordsOf(english), wordsOf(chinese)];
  return en || traditional ? { ...(en ? { en } : {}), ...(traditional ? { 'zh-Hant': traditional } : {}) } : undefined;
};
