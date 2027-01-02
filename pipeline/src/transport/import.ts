import { assign, type Claim, Identities, type Identity, resolveAll, sameName } from './identity.ts';
import type { Named } from '../formats.ts';
import { titleOf } from '../languages.ts';
import type { Code, Line, Pattern, Place, Timetable, Track, TrackCell } from './model.ts';
import type { Stored } from './store.ts';

/** A network whose places and lines still have the keys of the source. */
export interface Draft extends Omit<Stored, 'tracks'> {
  /** The identifier or the words to make one from, for a key that has none yet. */
  proposals: Map<string, string>;
  tracks?: { cells: TrackCell[]; read: (file: string) => Track[] };
}

/** The name in the language of the source, by which the register knows an entity. */
export const sourceName = (language = 'en', named: Named) => named.names[language] ?? titleOf(named, 'en');

/** One scheme can be all a source has, so the manifest says which ones tell two entities apart. */
const identifying = (schemes: string[], codes: Code[] = []) => codes.filter(({ scheme }) => schemes.includes(scheme));
const claimOf = (draft: Draft, entity: Place | Line, schemes: string[]): Claim => ({
  kind: 'role' in entity ? 'line' : entity.kind,
  name: sourceName(draft.manifest.language, entity),
  operators: entity.operators ?? [],
  codes: identifying(schemes, entity.codes),
});

export interface Review {
  key: string;
  reason: string;
  candidates: string[];
  claim: Claim;
  proposal: string;
}
export interface Resolved {
  /** Keys of the source and the identifiers they stand for. */
  ids: Map<string, string>;
  identities: Identity[];
  changes: string[];
  review: Review[];
}

/** Nothing gets an identifier here. What matches no entity is listed for a person. */
export function resolveDraft(draft: Draft, identities: Identities): Resolved {
  const schemes = draft.manifest.identifiedBy;
  const entities = [...draft.places, ...draft.lines];
  const claims = entities.map((entity) => claimOf(draft, entity, schemes));
  const verdicts = resolveAll(identities, claims);
  const resolved: Resolved = { ids: new Map(), identities: [], changes: [], review: [] };
  const rows = new Map(identities.rows.map((row) => [row.id, row]));
  for (const [i, verdict] of verdicts.entries()) {
    const { id: key } = entities[i];
    const claim = claims[i];
    if ('review' in verdict) {
      const { review: reason, candidates } = verdict;
      resolved.review.push({
        key,
        reason,
        candidates,
        claim,
        proposal: draft.proposals.get(key) ?? titleOf(entities[i], 'en'),
      });
      continue;
    }
    resolved.ids.set(key, verdict.id);
    const row = rows.get(verdict.id)!;
    if (verdict.changed)
      resolved.changes.push(`${verdict.id}: ${verdict.changed} is now ${claim.operators.join(' ')} ${claim.name}`);
    rows.set(verdict.id, merge(row, claim));
  }
  resolved.identities = [...rows.values()];
  return resolved;
}
function merge(row: Identity, claim: Claim): Identity {
  const known = new Set(row.codes.map(({ scheme, value }) => `${scheme}:${value}`));
  return {
    ...row,
    name: claim.name,
    operators: claim.operators,
    codes: [...row.codes, ...claim.codes.filter(({ scheme, value }) => !known.has(`${scheme}:${value}`))],
  };
}

/** Gives what is under review its identifiers, after a person read the list. */
export function accept(
  resolved: Resolved,
  region: string,
  version: string,
  reserved: { has: (id: string) => boolean },
) {
  const rows = new Map(resolved.identities.map((row) => [row.id, row]));
  const taken = { has: (id: string) => rows.has(id) || reserved.has(id) };
  const used = new Set(resolved.ids.values());
  const ids = new Map(resolved.ids);
  for (const { key, reason, candidates, claim, proposal } of resolved.review) {
    const match = candidates.find((id) => {
      const row = rows.get(id)!;
      return (
        reason !== 'unknown' &&
        !used.has(id) &&
        sameName(row.name) === sameName(claim.name) &&
        (!row.operators.length || row.operators.some((operator) => claim.operators.includes(operator)))
      );
    });
    const exact = proposal.startsWith('=') ? proposal.slice(1) : undefined;
    const id = match ?? (exact && !rows.has(exact) ? exact : assign(region, exact ?? proposal, taken));
    const own = new Set(claim.codes.map(({ scheme, value }) => `${scheme}:${value}`));
    /* A code belongs to one entity at a time. Whoever had it before keeps it with its last day. */
    for (const row of rows.values())
      if (row.id !== id)
        row.codes = row.codes.map((code) =>
          !code.to && own.has(`${code.scheme}:${code.value}`) && sameFamily(row.kind, claim.kind)
            ? { ...code, to: version }
            : code,
        );
    const before = rows.get(id);
    rows.set(
      id,
      before
        ? merge(
            {
              ...before,
              codes: before.codes.map((code) =>
                code.to || own.has(`${code.scheme}:${code.value}`) ? code : { ...code, to: version },
              ),
            },
            claim,
          )
        : { id, ...claim },
    );
    ids.set(key, id);
    used.add(id);
  }
  return { ids, identities: [...rows.values()].filter(({ codes }) => codes.length) };
}
const sameFamily = (a: string, b: string) => (a === 'line') === (b === 'line');

/** Puts permanent identifiers in place of the keys of the source. */
export function rename(draft: Draft, ids: Map<string, string>, identities: Identity[]): Stored {
  const { proposals: _, ...network } = draft;
  const to = (key: string) => {
    const id = ids.get(key);
    if (!id) throw new Error(`${draft.manifest.id}: ${key} has no identifier`);
    return id;
  };
  const rows = new Map(identities.map((row) => [row.id, row]));
  const former = (id: string) => rows.get(id)?.codes.filter((code) => code.to) ?? [];
  const keyed = <T>(record: Record<string, T>, key = to) =>
    Object.fromEntries(Object.entries(record).map(([name, value]) => [key(name), value]));
  const patternIds = new Map<string, string>();
  const titles = new Map(draft.places.map((place) => [place.id, titleOf(place, 'en')]));
  const pattern = ({ towards, ...entry }: Pattern): Pattern => {
    const [line] = entry.lines;
    const id = line && entry.id.startsWith(`${line}.`) ? to(line) + entry.id.slice(line.length) : entry.id;
    patternIds.set(entry.id, id);
    return {
      ...entry,
      id,
      lines: entry.lines.map(to),
      calls: entry.calls.map(to),
      ...(towards && towards !== titles.get(entry.bound ?? entry.calls.at(-1)!) ? { towards } : {}),
      ...(entry.bound ? { bound: to(entry.bound) } : {}),
    };
  };
  const named = (id: string) => patternIds.get(id) ?? id;
  const patterns = network.patterns.map(pattern);
  const timetables = network.timetables.map((timetable): Timetable => ({
    ...timetable,
    ...(timetable.patterns ? { patterns: timetable.patterns.map(pattern) } : {}),
    trips: timetable.trips.map(([id, of, ...rest]) => [id, named(of), ...rest]),
    ...(timetable.headways ? { headways: keyed(timetable.headways, named) } : {}),
    ...(timetable.windows ? { windows: keyed(timetable.windows, named) } : {}),
  }));
  return {
    ...network,
    places: network.places.map((place) => {
      const id = to(place.id);
      const codes = [...(place.codes ?? []), ...former(id)];
      return {
        ...place,
        id,
        ...(place.parent ? { parent: to(place.parent) } : {}),
        ...(codes.length ? { codes } : {}),
      };
    }),
    lines: network.lines.map((line) => ({
      ...line,
      id: to(line.id),
      ...(line.over?.length ? { over: line.over.map(to) } : {}),
      ...(line.places ? { places: line.places.map(to) } : {}),
    })),
    patterns,
    timetables,
    ...(network.paths
      ? {
          paths: {
            sections: network.paths.sections.map((section) => ({
              ...section,
              from: to(section.from),
              to: to(section.to),
              lines: section.lines.map(to),
            })),
            patterns: keyed(network.paths.patterns, named),
          },
        }
      : {}),
    ...(network.overview ? { overview: network.overview.map(([line, ...rest]) => [to(line), ...rest]) } : {}),
    ...(network.tracks
      ? {
          tracks: {
            cells: network.tracks.cells,
            read: (file) => draft.tracks!.read(file).map((track) => ({ ...track, lines: track.lines.map(to) })),
          },
        }
      : {}),
    links: network.links.map((link) => ({ ...link, from: to(link.from), to: to(link.to) })),
    exits: network.exits.map((exit) => ({ ...exit, place: to(exit.place) })),
    fares: network.fares.map((fare) => ({
      ...fare,
      ...(fare.lines ? { lines: fare.lines.map(to) } : {}),
      ...(fare.zones ? { zones: keyed(fare.zones) } : {}),
      ...(fare.boarding ? { boarding: keyed(fare.boarding) } : {}),
    })),
    ...(network.labels ? { labels: keyed(network.labels) } : {}),
    ...(network.plans
      ? {
          plans: Object.fromEntries(
            Object.entries(network.plans).map(([key, plan]) => [to(key), { ...plan, station: to(key) }]),
          ),
        }
      : {}),
    ...(network.graphs ? { graphs: keyed(network.graphs) } : {}),
    ...(network.facilities ? { facilities: { ...network.facilities, places: keyed(network.facilities.places) } } : {}),
    ...(network.demand ? { demand: { ...network.demand, places: keyed(network.demand.places) } } : {}),
  };
}
