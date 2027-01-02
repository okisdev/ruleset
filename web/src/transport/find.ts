import { plain } from 'atlas-pipeline/names';
import type { Line, NamedOperator, Place } from 'atlas-pipeline/transport/model';
import type { Net } from 'atlas-pipeline/transport/net';

interface Entry<T> {
  value: T;
  codes: string[];
  names: string[];
}
interface Entries {
  places: Entry<Place>[];
  lines: Entry<Line>[];
  operators: Entry<NamedOperator>[];
}
export interface Matches {
  places: Place[];
  lines: Line[];
  operators: NamedOperator[];
}

const entry = <T>(value: T, codes: string[], names: (string | undefined)[]): Entry<T> => ({
  value,
  codes: codes.map(plain),
  names: [...new Set(names.flatMap((name) => (name ? [plain(name)] : [])))],
});
const codesOf = ({ codes = [] }: Place | Line | NamedOperator) => codes.flatMap(({ value, to }) => (to ? [] : [value]));
const prepared = new WeakMap<Net, Entries>();
function entriesOf(net: Net): Entries {
  const known = prepared.get(net);
  if (known) return known;
  const entries: Entries = {
    places: net.places
      .filter(({ kind }) => kind !== 'platform' && kind !== 'entrance')
      .map((place) => {
        const { name, zh, zhHant, local, reading, road, aliases = [] } = place;
        return entry(place, codesOf(place), [name, zh, zhHant, local, reading, road, ...aliases]);
      }),
    lines: net.lines.map((line) => {
      const { name, zh, zhHant, local, sign } = line;
      return entry(line, [...(sign ? [sign] : []), ...codesOf(line)], [name, zh, zhHant, local]);
    }),
    operators: [...net.operators.values()].map((operator) =>
      entry(operator, codesOf(operator), [operator.name, operator.zh, operator.zhHant]),
    ),
  };
  prepared.set(net, entries);
  return entries;
}

const none = 4;
/** A code comes first, then a whole name, then the start of one, then a part of one. */
function rank(wanted: string, { codes, names }: Entry<unknown>) {
  if (codes.includes(wanted)) return 0;
  let best = none;
  for (const name of names) {
    const at = name.indexOf(wanted);
    if (at >= 0) best = Math.min(best, name === wanted ? 1 : at ? 3 : 2);
  }
  return best;
}
function best<T>(entries: Entry<T>[], wanted: string, limit: number, weigh: (value: T) => number = () => 0) {
  return entries
    .map((entry) => ({ entry, score: rank(wanted, entry) }))
    .filter(({ score }) => score < none)
    .map(({ entry: { value, names }, score }) => ({
      value,
      score,
      weight: weigh(value),
      length: names[0]?.length ?? 0,
    }))
    .sort((a, b) => a.score - b.score || b.weight - a.weight || a.length - b.length)
    .slice(0, limit)
    .map(({ value }) => value);
}

/** What a text finds in the open network: a busy place comes before a quiet one. */
export function findIn(net: Net, text: string, limit: number): Matches {
  const wanted = plain(text).trim();
  const entries = entriesOf(net);
  if (!wanted) return { places: [], lines: [], operators: [] };
  const role = net.entry.counts.services ? 'service' : 'infrastructure';
  return {
    places: best(entries.places, wanted, limit, ({ id }) => net.linesAt(net.members(id), role).length),
    lines: best(entries.lines, wanted, limit),
    operators: best(entries.operators, wanted, limit),
  };
}
