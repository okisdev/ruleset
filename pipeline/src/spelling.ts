import { Converter } from 'opencc-js';
import type { Named, Names } from './formats.ts';
import { signsOf } from './languages.ts';

/** What an entity says about its signs, which is nothing where they are in English alone. */
export const localTo = (region: string): Pick<Named, 'local'> => {
  const local = signsOf(region);
  return local.length === 1 && local[0] === 'en' ? {} : { local };
};

const scripts = (
  'Hira Kana Hang Hani Cyrl Arab Hebr Grek Geor Armn Thai Laoo Khmr Mymr Deva Beng Taml Telu Knda Mlym Gujr Guru ' +
  'Orya Sinh Ethi Tibt Mong'
)
  .split(' ')
  .map((script) => [script, new RegExp(`\\p{Script=${script}}`, 'u')] as const);
const foreign = /(?!\p{Script=Latin})\p{L}/u;
const syllables = /[\p{Script=Hira}\p{Script=Kana}\p{Script=Hang}]/u;
/** Turns what a source wrote in the other script, or leaves the text as it is. */
export const simplified = Converter({ from: 't', to: 'cn' });
const traditional = Converter({ from: 'cn', to: 't' });
const japanese = Converter({ from: 't', to: 'jp' });
/** The characters of Shift JIS, which Japanese is written with. */
const kanji = new Set(
  Array.from({ length: 0xfc - 0x80 }, (_, at) => 0x81 + at).flatMap((lead) =>
    Array.from(
      new TextDecoder('shift_jis').decode(
        Uint8Array.from({ length: 2 * (0xfc - 0x3f) }, (_, at) => (at % 2 ? 0x40 + (at >> 1) : lead)),
      ),
    ),
  ),
);
const han = /\p{Script=Han}/gu;
/** Han characters are in the language of the place, unless they have a form that it does not write. */
function hanOf(text: string, own: string) {
  if (own.startsWith('zh')) return own;
  if (own === 'ja' && text.match(han)!.every((letter) => kanji.has(letter))) return own;
  const whole = traditional(text);
  const isJapanese = japanese(whole) === text;
  if (simplified(text) === text) return 'zh-Hans';
  return isJapanese && whole !== text ? 'ja' : 'zh-Hant';
}
const latin = /\p{Script=Latin}/gu;
const lookalike = /[\p{Script=Cyrl}\p{Script=Grek}]/gu;
/** The language that a name is most likely in, by its letters and where it is used. Latin letters count as English. */
export function languageOf(text: string, region?: string): string {
  if (!foreign.test(text)) return 'en';
  const script = scripts.find(([, letters]) => letters.test(text))?.[0];
  /* Some English names have a Cyrillic letter that looks like a Latin one. */
  if ((text.match(latin) ?? []).length > (text.match(lookalike) ?? []).length && /^(Cyrl|Grek)$/.test(script ?? ''))
    return 'en';
  const own = region ? signsOf(region)[0] : 'en';
  if (!script) return own;
  if (script === 'Hira' || script === 'Kana') return 'ja';
  if (script === 'Hang') return 'ko';
  if (script === 'Hani') return hanOf(text, own);
  return new Intl.Locale(own).maximize().script === script ? own : new Intl.Locale(`und-${script}`).maximize().language;
}

/** The columns that a source has its names in. */
export interface Columns {
  name?: string;
  zh?: string;
  zhHant?: string;
  /** In the main language of the place. */
  local?: string;
}
/** What the columns say, without those that only repeat another one because the source had nothing better. */
export function namesOf({ name, zh, zhHant, local }: Columns, region?: string): Names {
  const first = name && languageOf(name, region);
  const chinese =
    Boolean(zh && zhHant) && !syllables.test(`${zh}${zhHant}`) && !(first === 'en' && zh === name && zhHant === name);
  const names: Names = {
    ...(name && first && !(chinese && first.startsWith('zh')) ? { [first]: name } : {}),
    ...(chinese ? { 'zh-Hans': zh, 'zh-Hant': zhHant } : {}),
  };
  if (local && region) names[signsOf(region)[0]] ??= local;
  return names;
}

/** The columns of a source as an entity has them. */
export const calledIn = (region: string, columns: Columns): Named => ({
  names: namesOf(columns, region),
  ...localTo(region),
});
