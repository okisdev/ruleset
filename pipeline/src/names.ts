/** Letters without case and accents, so that `Mexico` finds `México`. */
export const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .normalize('NFC')
    .replace(/[ァ-ヶ]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60));
export const wordsOf = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export const isHan = (text: string) => /^\p{Script=Han}/u.test(text);

/** What a station is called besides its name, which finds none by itself. */
const common =
  /^(station|stations|railway|rail|metro|train|subway|halt|stop|the|of|in|gare|de|del|des|du|di|la|bahnhof|haltepunkt|estacion|stazione|(火?[车車]|地[铁鐵])?站|停车场|駅|역|вокзал|станция)$/;
export const isCommon = (word: string) => common.test(word);
const ending = /((火?[车車]|地[铁鐵])?站|駅)$/;

const count = 128;
export const shards = Array.from({ length: count }, (_, index) => String(index));
const shardAt = (start: string) => {
  let sum = 7;
  for (const letter of start) sum = (sum * 31 + letter.codePointAt(0)!) % 1_000_003;
  return String(sum % count);
};
/** The file that holds the stations with a word like this one: by its first Han character, or by the first two letters. */
export function shardOf(word: string) {
  const [first, second] = word;
  return isHan(word) ? shardAt(first) : second ? shardAt(first + second) : undefined;
}
/** The files that a name stands in. Han runs its words together, so any character can be the start of what is typed. */
export function shardsOf(name: string) {
  return wordsOf(plain(name))
    .filter((word) => !isCommon(word))
    .flatMap((word) => [shardOf(word), ...(word.replace(ending, '').match(/\p{Script=Han}/gu) ?? []).map(shardAt)])
    .filter((shard) => shard !== undefined);
}
/** The files that an exact word stands in, which a word of one letter has as well: the sign of a line, or the code of a stop. */
export const exactShard = (word: string) => shardOf(word) ?? shardAt(word);
