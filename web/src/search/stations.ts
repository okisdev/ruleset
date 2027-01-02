import type { StationNames } from 'atlas-pipeline/formats';
import { isCommon, shardOf } from 'atlas-pipeline/names';
import { placeName, standardName } from '../page/directory.ts';
import { LANGUAGES } from '../page/words/index.ts';
import { type Hit, INSIDE, OPEN, START, WHOLE, WORD } from './hit.ts';
import { isHan, marked, plain, wordsOf } from './text.ts';

const MOST = 8;
interface Entry {
  station: StationNames;
  names: string[];
  words: string[];
  codes: string[];
  weight: number;
}
const read = new WeakMap<StationNames[], Entry[]>();
function entriesOf(list: StationNames[]) {
  let entries = read.get(list);
  if (!entries) {
    entries = list.map((station) => {
      const { name, zh, zhHant, local, code, rank } = station;
      const names = [...new Set([name, zh, zhHant, local].filter((text) => text !== undefined).map(plain))];
      return {
        station,
        names,
        words: names.flatMap(wordsOf),
        codes: code ? [code] : [],
        weight: 1 / (1 + rank / 1000),
      };
    });
    read.set(list, entries);
  }
  return entries;
}

const spoken = new Map<string, string[]>();
function placeWords(region: string) {
  if (!spoken.has(region))
    spoken.set(region, [
      region,
      ...LANGUAGES.flatMap((words) => [placeName(region, words), standardName(region, words)]).flatMap((name) => {
        const own = plain(name);
        return [own, ...wordsOf(own)];
      }),
    ]);
  return spoken.get(region)!;
}

/** The files of names that can hold what a text looks for. */
export const shardsIn = (text: string) => {
  const words = wordsOf(plain(text)).filter((word) => !isCommon(word));
  return [...new Set(words.slice(0, 4).flatMap((word) => shardOf(word) ?? []))];
};

/** What an entry is called: its names, the words in them, its codes as they are written and the territories it is in. */
export interface Called {
  names: string[];
  words: string[];
  codes: string[];
  regions: string[];
}

/** How well a text fits what something is called. A word can also name the territory, as in `seoul station korea`. */
export function fitting(text: string) {
  const query = plain(text.trim()).replace(/\s+/g, ' ');
  const telling = wordsOf(query).filter((token) => !isCommon(token));
  const short = telling.join(' ');
  const starts = (own: string[], token: string) => own.some((word) => word.startsWith(token));
  const whole = (name: string) =>
    name === query ||
    (name.startsWith(short) &&
      wordsOf(name.slice(short.length)).every(isCommon) &&
      !/^[^\s站駅역车車火地]/.test(name.slice(short.length)));
  return ({ names, words, codes, regions }: Called): Pick<Hit, 'fit' | 'evidence'> | undefined => {
    if (!telling.length) return;
    const code = codes.find((code) => code.toLowerCase().startsWith(query));
    const fit =
      code?.length === query.length || names.some(whole)
        ? WHOLE
        : code || names.some((name) => name.startsWith(query))
          ? START
          : telling.some((token) => starts(words, token)) &&
              telling.every(
                (token) => starts(words, token) || regions.some((region) => starts(placeWords(region), token)),
              )
            ? WORD
            : isHan(query) && names.some((name) => name.includes(query))
              ? INSIDE
              : undefined;
    return fit === undefined ? undefined : { fit, ...(code ? { evidence: marked(code, 0, query.length) } : {}) };
  };
}

/** Finds stations by their names and codes, the best known first. */
export function stationHits(list: StationNames[], text: string, open?: string): Hit[] {
  const fit = fitting(text);
  return entriesOf(list)
    .flatMap(({ station, weight, ...called }): Hit[] => {
      const { id, region, networks } = station;
      const found = fit({ ...called, regions: [region] });
      if (!found) return [];
      const here = open !== undefined && networks?.includes(open);
      return [
        {
          key: `station ${id}`,
          to: here ? { network: open, stop: id } : { place: region, station: id },
          subject: { station },
          /* Before the stops that are named after it. */
          weight: here ? OPEN + 10 + weight : weight,
          ...found,
        },
      ];
    })
    .sort((a, b) => a.fit - b.fit || b.weight - a.weight)
    .slice(0, MOST);
}
