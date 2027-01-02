import { exactShard, plain, shards, shardsOf, wordsOf } from '../names.ts';
import type { Code, Line, Place, TransportName } from '../transport/model.ts';
import type { Stored } from '../transport/store.ts';

/** The names of lines and places, cut into the files that a search picks by the words it looks for. */
export function transportNames(networks: Stored[], directory: ReadonlySet<string>) {
  const cut = new Map(shards.map((shard): [string, TransportName[]] => [shard, []]));
  for (const { manifest, places, labels = {}, lines, patterns, timetables } of networks) {
    const { id: network, signs = [] } = manifest;
    const shown = (codes: Code[] = []) => {
      const current = codes.filter(({ to }) => !to);
      return [
        ...new Set(
          signs.flatMap((scheme) => current.filter((code) => code.scheme === scheme).map(({ value }) => value)),
        ),
      ];
    };
    const use = new Map<string, number>();
    const count = (ids: Iterable<string>) => {
      for (const id of new Set(ids)) use.set(id, (use.get(id) ?? 0) + 1);
    };
    for (const { calls } of [...patterns, ...timetables.flatMap((timetable) => timetable.patterns ?? [])]) count(calls);
    for (const line of lines) count(line.places ?? []);
    const length = new Map<string, number>();
    for (const { lines: on, calls } of patterns)
      for (const id of on) length.set(id, Math.max(length.get(id) ?? 0, calls.length));
    const weigh = (amount = 0) => Math.round(10 * Math.log2(1 + amount)) / 10;

    const byId = new Map(places.map((place) => [place.id, place]));
    /* The parts of a station that carry its name say nothing new about it. */
    const named = ({ id, name, parent }: Place): boolean =>
      directory.has(id) || (parent !== undefined && byId.get(parent)?.name === name && named(byId.get(parent)!));
    const add = (
      { id, name, zh, zhHant, local }: Place | Line,
      entry: Pick<TransportName, 'kind' | 'weight'> & Partial<TransportName>,
      also: string[],
    ) => {
      const own = [name, zh, zhHant, local].filter((text) => text !== undefined);
      const { listed, code } = entry;
      const extra = [...new Set(also)].filter((text) => text !== code && !own.includes(text));
      if (listed && !code && !extra.length) return;
      const row: TransportName = {
        network,
        id,
        name,
        ...(zh === name ? {} : { zh }),
        ...(zhHant === zh ? {} : { zhHant }),
        ...(local && !own.slice(0, 3).includes(local) ? { local } : {}),
        ...entry,
        ...(extra.length ? { also: extra } : {}),
      };
      const exact = [code, ...extra].flatMap((text) => (text ? wordsOf(plain(text)).map(exactShard) : []));
      for (const shard of new Set([...(listed ? [] : own.flatMap(shardsOf)), ...extra.flatMap(shardsOf), ...exact]))
        cut.get(shard)!.push(row);
    };
    for (const place of places) {
      if (place.kind === 'platform' || place.kind === 'entrance') continue;
      const [code, ...codes] = shown([...(place.codes ?? []), ...(labels[place.id]?.codes ?? [])]);
      const reading = place.reading ?? labels[place.id]?.reading;
      add(
        place,
        {
          kind: place.kind,
          weight: weigh(use.get(place.id)),
          ...(code ? { code } : {}),
          ...(named(place) ? { listed: true as const } : {}),
        },
        [...codes, ...(place.aliases ?? []), ...(reading ? [reading] : [])],
      );
    }
    for (const line of lines)
      add(
        line,
        {
          kind: 'line',
          weight: weigh(length.get(line.id) ?? line.places?.length),
          mode: line.mode,
          ...(line.sign ? { code: line.sign } : {}),
          ...(line.color ? { color: line.color } : {}),
        },
        [],
      );
  }
  return new Map(
    [...cut].map(([shard, entries]) => [`catalog/transport/names/${shard}.json`, JSON.stringify(entries)]),
  );
}
