import type { PageNetwork } from 'atlas-pipeline/formats';
import { serviceTime } from 'atlas-pipeline/service-day';
import type { TransportName } from 'atlas-pipeline/transport/model';
import { entriesFor } from 'atlas-pipeline/transport/timetable';
import { exactShard, isCommon } from 'atlas-pipeline/names';
import { inTurn, numbersOf, readIndex } from '../transport/data.ts';
import { AROUND, type Hit, OPEN, WHOLE } from './hit.ts';
import { fitting } from './stations.ts';
import { plain, wordsOf } from './text.ts';

const MOST = 8;
const LINE = 300;
const TRIP = 20_000;

/** The files of names that can hold what a text looks for. The sign of a line can be a single letter. */
export const nameShards = (text: string) => [
  ...new Set(
    wordsOf(plain(text))
      .filter((word) => !isCommon(word))
      .slice(0, 4)
      .map(exactShard),
  ),
];

interface Entry {
  value: TransportName;
  names: string[];
  words: string[];
  codes: string[];
}
const read = new WeakMap<TransportName[], Entry[]>();
function entriesOf(list: TransportName[]) {
  let entries = read.get(list);
  if (!entries) {
    entries = list.map((value) => {
      const { name, zh, zhHant, local, code, also = [], listed } = value;
      const own = listed ? [] : [name, zh, zhHant, local];
      const names = [...new Set([...own, ...also].flatMap((text) => (text ? [plain(text)] : [])))];
      return { value, names, words: names.flatMap(wordsOf), codes: code ? [code] : [] };
    });
    read.set(list, entries);
  }
  return entries;
}

/** Finds the lines and places of every network by their names, signs and codes. */
export function transportHits(
  list: TransportName[],
  text: string,
  networks: ReadonlyMap<string, Pick<PageNetwork, 'regions'>>,
  open?: string,
): Hit[] {
  const fit = fitting(text);
  return entriesOf(list)
    .flatMap(({ value, ...called }): Hit[] => {
      const { network, id, kind, listed } = value;
      const found = fit({ ...called, regions: networks.get(network)?.regions ?? [] });
      if (!found) return [];
      const line = kind === 'line';
      return [
        {
          key: listed ? `station ${id}` : `${line ? 'line' : 'stop'} ${id}`,
          to: { network, [line ? 'line' : 'stop']: id },
          subject: { transport: value },
          /* Stops are named after what is near them. */
          fit: kind === 'stop' && network !== open && !found.evidence ? Math.max(found.fit, AROUND) : found.fit,
          weight: 1 + value.weight / 10 + (line && found.fit === WHOLE ? LINE : 0) + (network === open ? OPEN : 0),
          ...(found.evidence ? { evidence: found.evidence } : {}),
        },
      ];
    })
    .sort((a, b) => a.fit - b.fit || b.weight - a.weight)
    .slice(0, MOST);
}

/** The networks whose trains have numbers that look like the text. */
export const numberedIn = (networks: PageNetwork[], text: string) =>
  networks.filter(({ numbers }) => numbers && new RegExp(numbers, 'i').test(text.trim()));

/** The train of a network with this number, in the timetables of today or else in any of them. */
export async function tripHits(network: string, text: string): Promise<Hit[]> {
  const entry = (await readIndex()).networks.find(({ id }) => id === network);
  if (!entry) return [];
  const number = text.trim().toUpperCase();
  const numbered = entry.timetables.filter((timetable) => timetable.numbered);
  const current = entriesFor(numbered, serviceTime(entry.timezone).day);
  const books = await inTurn(current.length ? current : numbered, ({ id }) => numbersOf(network, id));
  return books.some(({ numbers }) => Object.hasOwn(numbers, number))
    ? [
        {
          key: `trip ${network} ${number}`,
          to: { network, trip: number },
          subject: { trip: number, network },
          fit: WHOLE,
          weight: TRIP,
        },
      ]
    : [];
}
