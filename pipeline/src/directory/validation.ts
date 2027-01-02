import type { Named, Names } from '../formats.ts';

export interface Checks {
  fail: (message: string) => void;
  keys: (object: unknown, allowed: string[], where: string) => boolean;
  /** Throws every failure at once. */
  finish: () => void;
}

export const domain = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
export const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '' && !/[\r\n|]/.test(value);
export const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value);

export const isList = (value: unknown, accepts: (item: any) => boolean) =>
  Array.isArray(value) &&
  value.length > 0 &&
  new Set(value).size === value.length &&
  value.every((item) => accepts(item));

const isLanguage = (tag: string) => /^[a-z]{2,3}(-[A-Z][a-z]{3})?$/.test(tag);
export function namesError(names: Names | undefined) {
  if (typeof names !== 'object' || names === null || !Object.values(names).length) return 'needs names';
  const wrong = Object.keys(names).find((tag) => !isLanguage(tag) || !isText(names[tag]));
  if (wrong !== undefined) return `the name under ${wrong} needs a tag of a language and one line of text`;
  return undefined;
}
/** Chinese has a name in both scripts or none, and one that only repeats the English name is left out. */
export function pairError(names: Names | undefined) {
  const error = namesError(names);
  if (error) return error;
  const { en, 'zh-Hans': simplified, 'zh-Hant': traditional } = names!;
  if (!simplified !== !traditional) return 'zh-Hans and zh-Hant come together';
  if (en && simplified === en && traditional === en) return 'leave out a Chinese name that repeats the English one';
  return undefined;
}
/** What the directory keeps by hand has an English name at least. */
export function nameError({ names }: Partial<Named>) {
  const error = pairError(names);
  if (error) return error;
  if (!names?.en) return 'needs an English name';
  if (/\p{Script=Han}/u.test(names.en)) return 'the name under en is in English';
  return undefined;
}

export function validation(): Checks {
  const errors: string[] = [];
  function fail(message: string) {
    errors.push(message);
  }
  function keys(object: unknown, allowed: string[], where: string) {
    if (typeof object !== 'object' || object === null || Array.isArray(object)) {
      fail(`${where}: must be an object`);
      return false;
    }
    for (const key of Object.keys(object)) {
      if (!allowed.includes(key)) fail(`${where}: unknown key ${key}`);
    }
    return true;
  }
  function finish() {
    if (errors.length) throw new Error(errors.join('\n'));
  }
  return { fail, keys, finish };
}

export function isOfficialSource(value: unknown) {
  return typeof value === 'string' && URL.canParse(value) && new URL(value).protocol === 'https:';
}

export function isDate(value: unknown) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().startsWith(value)
  );
}

const timezones = new Map<string, boolean>();
export function isTimezone(name: string) {
  if (!timezones.has(name)) {
    try {
      timezones.set(
        name,
        /^[A-Z]\w+\/[\w/-]+$/.test(name) && Boolean(new Intl.DateTimeFormat('en', { timeZone: name })),
      );
    } catch {
      timezones.set(name, false);
    }
  }
  return timezones.get(name)!;
}

export function isTravelUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !isOfficialSource(value) || !/^https:\/\/[^/]/.test(value) || /\s/.test(value))
    return false;
  const { username, password, hostname, searchParams } = new URL(value);
  return (
    !username &&
    !password &&
    !/(^|\.)iata\.org\.*$/.test(hostname) &&
    ![...searchParams.keys()].some((name) =>
      /^(?:key|api[_-]?key|access_token|token|password|secret|signature)$/i.test(name),
    )
  );
}
