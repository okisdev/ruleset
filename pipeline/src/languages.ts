import type { Named, Names } from './formats.ts';

/** Where the signs are in another language than the one most people speak, or in more than one. */
const signs: Record<string, string[]> = {
  hk: ['zh-Hant', 'en'],
  mo: ['zh-Hant', 'pt'],
};
const languages = new Map<string, string>();
/** The language that names are kept under for a tag, which may carry a region: `zh-Hant-HK` and `zh-TW` read `zh-Hant`. */
export function languageFor(tag: string): string {
  let known = languages.get(tag);
  if (!known) {
    const { language, script } = new Intl.Locale(tag).maximize();
    known = language === 'zh' ? `zh-${script}` : language;
    languages.set(tag, known);
  }
  return known;
}
/** The languages that the signs of a territory are in, the main one first. */
export const signsOf = (region: string): string[] => signs[region] ?? [languageFor(`und-${region}`)];
const kin: Record<string, string> = { 'zh-Hans': 'zh-Hant', 'zh-Hant': 'zh-Hans' };
const inHan = /^(?=.*\p{Script=Han})[^\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+$/u;
const readsHan = (reader: string) => /^(zh|ja)\b/.test(reader);

/**
 * The language that an entity goes by for a reader. Who reads Han characters reads them on a sign in the other language
 * that is written in them, and a name on no sign there would only be a translation for somebody else.
 */
function chosen({ names, local = [] }: Named, tag: string) {
  const reader = languageFor(tag);
  const own = [reader, kin[reader]].find((tag) => names[tag]);
  if (own) return own;
  const near = readsHan(reader) && local.find((tag) => inHan.test(names[tag] ?? ''));
  return near || ['en', ...local, ...Object.keys(names)].find((tag) => names[tag]);
}
/** What an entity is called for a reader of a language. */
export function titleOf(named: Named, reader: string): string;
export function titleOf(named: Named | undefined, reader: string): string | undefined;
export function titleOf(named: Named | undefined, reader: string) {
  return named && (named.names[chosen(named, reader) ?? ''] ?? '');
}
/** The same for names that belong to no entity, such as the one of a kind of train. */
export const textIn = (names: Names | undefined, reader: string) => titleOf(names && { names }, reader);
/** What its signs say, unless they are in the language of the reader or say the same. */
export function signOf(named: Named, reader: string): string | undefined {
  const { names, local = [] } = named;
  const [language] = reader.split('-');
  if (local.some((tag) => tag.split('-')[0] === language)) return undefined;
  const title = titleOf(named, reader);
  return local.map((tag) => names[tag]).find((text) => text && text !== title);
}
/** Every name once, for a search. */
export const textsOf = ({ names }: Named): string[] => [
  ...new Set(Object.values(names).filter((text) => text !== undefined)),
];
