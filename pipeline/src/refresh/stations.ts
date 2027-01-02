import { replace } from '@okisdev/foundation/node';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isTerritory, readTerritories } from '../directory/territories.ts';
import { validation } from '../directory/validation.ts';
import type { City, Station } from '../formats.ts';
import { kilometers } from '../distance.ts';
import { signsOf, titleOf } from '../languages.ts';
import { namesOf } from '../spelling.ts';
import { plainName } from '../networks/places.ts';
import { data } from '../paths.ts';
import type { RawStation } from '../stations.ts';
import { round } from './crawl.ts';
import { chineseOf } from './organizations.ts';
import { placeChecker } from './stores.ts';
import { ask, last } from './wikidata.ts';

/** What Wikidata says about a station. */
export interface Known {
  classes: string[];
  /** The countries that it is said to be in, which are two on disputed ground. */
  countries: string[];
  states: string[];
  /** It has a day on which it closed. */
  gone?: boolean;
  /** An operator or a timetable has a code for it. */
  coded?: boolean;
  /** It has a line or a next station. */
  served?: boolean;
  opened?: string;
  position?: [number, number];
  labels: Record<string, string>;
  /** How many wikis write about it. */
  links: number;
}
/** The classes of Wikidata below each kind of station. */
export type Classes = Record<'station' | 'metro' | 'tram', Set<string>>;

const roots = { station: 'Q55488', metro: 'Q928830', tram: 'Q2175765' };
const open = 'Q55654238';
/** Territories whose light rail Wikidata calls a tram. Trams elsewhere stop at corners and not at stations. */
const lightRail = new Set(['tw']);
const chinese = ['zh', 'zh-hans', 'zh-hant', 'zh-hk', 'zh-tw'];
/** Territories that Wikidata also puts into the first one. */
const within: Record<string, string[]> = { cn: ['hk', 'mo'] };
/** Where trains pass each other and nobody gets on, and two that stand for the stations of several companies. */
const signal = /信号[場所]|신호[장소]$/;
const doubled = new Set(['Q111597988', 'Q124316456']);
/** Territories where Wikidata calls many a depot open that is a museum now. A line, a neighbor or a code tells the real ones. */
const withDepots = new Set(['us', 'ca']);
const batch = 250;
const largestChange = 0.2;
/** The part of the stations with an unknown state from which on a territory is too full of holes to list. */
const mostUnsure = 0.25;
/** One or two stations of a country with many tell nobody anything. */
const fewest = 10;
/** Kilometers within which two of one name are one station. */
const apart = 0.5;
/** What `data/stations/` lists in full, so that nothing is added to it. */
const complete: Record<string, RawStation['type'][]> = { cn: ['railway'], hk: ['railway', 'metro', 'light-rail'] };

const tidy = (text: string) =>
  text
    .replaceAll(/\s*[(（][^)）]*[)）]/g, '')
    .replace(/;.*/, '')
    .replace(/(?<=(station|halt|stop)), .*$/i, '')
    .replaceAll(/\s*\|\s*/g, ' / ')
    .replaceAll('_', ' ')
    .replaceAll('挢', '桥')
    .replace(/\s+/g, ' ')
    .trim();

/** The language of a territory, which names its stations. */
export const spokenIn = (region: string) => new Intl.Locale(`und-${region}`).maximize().language;

/** Whether nobody says if it is open. */
const isUnsure = ({ states, gone, coded }: Known) => !states.length && !gone && !coded;

/** The entry of a station, or nothing when it is closed, not yet open or only a tram stop. */
export function entryOf(known: Known, region: string, classes: Classes, today: string): RawStation | undefined {
  const { states, gone, coded, served, opened, position, labels, links } = known;
  const is = (kind: keyof Classes) => known.classes.some((name) => classes[kind].has(name));
  if (
    !position ||
    !(is('station') || is('tram')) ||
    (is('tram') && !is('metro') && !known.classes.includes(roots.station) && !lightRail.has(region))
  )
    return;
  if (states.length ? !states.includes(open) : gone || !coded) return;
  if (opened && opened > today) return;
  if (!links && !coded) return;
  if (withDepots.has(region) && !served && !coded) return;
  const language = spokenIn(region);
  const spoken = language === 'zh' ? undefined : labels[language];
  if (spoken && signal.test(tidy(spoken))) return;
  const name = [labels.en, labels.mul, spoken, labels.zh].find(Boolean);
  if (!name) return;
  /* A platform by a kilometer stone, which only a list of codes knows. */
  if (!links && !/\p{Script=Latin}/u.test(name)) return;
  return {
    type: is('metro') ? 'metro' : is('tram') ? 'light-rail' : 'railway',
    names: {
      ...namesOf({ name: tidy(name) }, region),
      ...Object.fromEntries(
        Object.entries(chineseOf({ names: [] }, labels, region)).map(([tag, text]) => [tag, tidy(text!)]),
      ),
      ...(spoken ? { [language]: tidy(spoken) } : {}),
    },
    position,
    links,
  };
}

type Called = Pick<RawStation, 'names' | 'position'>;
/** Leaves one of those that Wikidata splits by company or line, the best known, and none that `data/stations/` lists. */
export function merged(found: [item: string, entry: RawStation][], region: string, listed: Called[] = []) {
  const [spoken] = signsOf(region);
  const called = ({ names }: Called) =>
    plainName(
      (names[spoken] ?? names['zh-Hans'] ?? titleOf({ names }, 'en')).replace(
        /\b(railway|metro|train|station)\b/gi,
        '',
      ),
    );
  const kept = Map.groupBy(listed, called);
  return found
    .toSorted(([, a], [, b]) => b.links - a.links)
    .filter(([, entry]) => {
      const name = called(entry);
      const others = kept.get(name) ?? [];
      if (others.some(({ position }) => kilometers(position, entry.position) < apart)) return false;
      kept.set(name, [...others, entry]);
      return true;
    });
}

async function classesBelow(): Promise<Classes> {
  const found = await Promise.all(
    Object.entries(roots).map(async ([kind, root]) => {
      const rows = await ask(`SELECT DISTINCT ?c WHERE { ?c wdt:P279* wd:${root} }`);
      return [kind, new Set(rows.map(({ c }) => last(c!.value)))];
    }),
  );
  return Object.fromEntries(found);
}

/** A few at a time, because Wikidata serves five questions of one reader at once. */
async function inTurn<In, Out>(list: In[], work: (entry: In) => Promise<Out[]>): Promise<Out[]> {
  const left = [...list];
  const found: Out[] = [];
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      for (let next = left.shift(); next !== undefined; next = left.shift()) found.push(...(await work(next)));
    }),
  );
  return found;
}
const cut = <Entry>(list: Entry[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, index) => list.slice(index * size, (index + 1) * size));

const below = async (parts: string[]) =>
  (
    await ask(
      `SELECT DISTINCT ?i WHERE { VALUES ?part { ${parts.map((part) => `wd:${part}`).join(' ')} } ?i wdt:P17|wdt:P131|wdt:P131/wdt:P131 ?part; wdt:P625 ?p; wdt:P31/wdt:P279* wd:${roots.station} }`,
    )
  ).map(({ i }) => last(i!.value));

async function stationsIn(country: string[], region: string, classes: Classes, byHand: string[], parts: string[]) {
  /* The usual classes hold too many stations for one answer. */
  const usual = ['Q55488', 'Q928830', 'Q22808403', 'Q22808404', 'Q55678'];
  const rest = [...classes.station.union(classes.tram)].filter(
    (name) => !usual.includes(name) && (lightRail.has(region) || !classes.tram.has(name)),
  );
  const items = new Set([
    ...byHand,
    ...(await inTurn([...usual.map((name) => [name]), ...cut(rest, 60)], async (group) =>
      (
        await ask(
          `SELECT DISTINCT ?i WHERE { VALUES ?c { ${group.map((name) => `wd:${name}`).join(' ')} } VALUES ?in { ${country.map((name) => `wd:${name}`).join(' ')} } ?i wdt:P31 ?c; wdt:P17 ?in }`,
        )
      ).map(({ i }) => last(i!.value)),
    )),
  ]);
  /* Those of a part can name the whole as their country. */
  if (Object.values(within).flat().includes(region)) for (const item of await below(country)) items.add(item);
  if (parts.length) for (const item of await below(parts)) items.delete(item);
  for (const item of doubled) items.delete(item);
  const languages = [...new Set(['en', 'mul', spokenIn(region), ...chinese])];
  const known = await inTurn(cut([...items], batch), async (group) =>
    (
      await ask(`SELECT ?i (SAMPLE(?p) AS ?at) (SAMPLE(?e) AS ?end) (SAMPLE(?o) AS ?code) (SAMPLE(?v) AS ?served) (SAMPLE(?s) AS ?links) (MIN(?d) AS ?opened)
        (GROUP_CONCAT(DISTINCT ?c; separator=" ") AS ?classes) (GROUP_CONCAT(DISTINCT ?u; separator=" ") AS ?states)
        (GROUP_CONCAT(DISTINCT ?in; separator=" ") AS ?countries) (GROUP_CONCAT(DISTINCT ?l; separator="\\n") AS ?labels)
        WHERE { VALUES ?i { ${group.map((item) => `wd:${item}`).join(' ')} } ?i wdt:P31 ?c; wikibase:sitelinks ?s; wdt:P625 ?p; wdt:P17 ?in.
        OPTIONAL { ?i wdt:P3999|wdt:P576 ?e } OPTIONAL { ?i wdt:P296|wdt:P722|wdt:P954 ?o }
        OPTIONAL { ?i wdt:P197|wdt:P81|wdt:P1192 ?v }
        OPTIONAL { ?i wdt:P5817 ?u } OPTIONAL { ?i wdt:P1619 ?d }
        OPTIONAL { ?i rdfs:label ?n FILTER(LANG(?n) IN (${languages.map((name) => `"${name}"`).join(', ')}))
          BIND(CONCAT(LANG(?n), " ", STR(?n)) AS ?l) }
        } GROUP BY ?i`)
    ).map((row): [string, Known] => {
      const at = /^Point\((\S+) (\S+)\)$/.exec(row.at?.value ?? '');
      const list = (name: string) => (row[name]?.value ?? '').split(' ').filter(Boolean).map(last);
      return [
        last(row.i!.value),
        {
          classes: list('classes'),
          countries: list('countries'),
          states: list('states'),
          ...(row.end ? { gone: true } : {}),
          ...(row.code ? { coded: true } : {}),
          ...(row.served ? { served: true } : {}),
          ...(row.opened ? { opened: row.opened.value.slice(0, 10) } : {}),
          ...(at ? { position: [round(Number(at[1])), round(Number(at[2]))] } : {}),
          labels: Object.fromEntries(
            (row.labels?.value ?? '')
              .split('\n')
              .filter(Boolean)
              .map((label) => [label.slice(0, label.indexOf(' ')), label.slice(label.indexOf(' ') + 1)]),
          ),
          links: Number(row.links?.value ?? 0),
        },
      ];
    }),
  );
  return known;
}

if (import.meta.main) {
  const accept = process.argv.includes('--accept');
  const wanted = process.argv.slice(2).filter((name) => !name.startsWith('--'));
  const checks = validation();
  const cities = [...readTerritories<City>(data, 'cities', checks, isTerritory)].map(({ region, entry }) => ({
    ...entry,
    region,
  }));
  const listed = [...readTerritories<Station>(data, 'stations', checks, isTerritory)];
  checks.finish();
  const fits = placeChecker(cities);
  const classes = await classesBelow();
  /* Denmark shares its code with the kingdom around it, and only the kingdom has the one of the Netherlands. */
  const countries = Map.groupBy(
    (await ask('SELECT ?c ?code WHERE { ?c wdt:P297 ?code }')).map(({ c, code }) => ({
      code: code!.value.toLowerCase(),
      item: last(c!.value),
    })),
    ({ code }) => code,
  );
  const itemsOf = (region: string) => [
    ...(countries.get(region) ?? []).map(({ item }) => item),
    ...(region === 'nl' ? ['Q55'] : []),
  ];
  const territoryOf = new Map([...countries].flatMap(([code, named]) => named.map(({ item }) => [item, code])));
  /* One in two countries goes with the nearest city, so that it is listed once and where `cities/` has its surroundings. */
  const isIn = (region: string, { countries: said, position }: Known) => {
    const claimed = new Set(said.flatMap((item) => territoryOf.get(item) ?? []));
    if (claimed.size < 2 || !claimed.has(region) || !position) return true;
    const near = cities
      .filter((city) => claimed.has(city.region))
      .map((city) => ({ region: city.region, away: kilometers(city.position, position) }))
      .reduce((best, city) => (city.away < best.away ? city : best));
    return near.region === region;
  };
  const root = join(data, 'generated/stations');
  mkdirSync(root, { recursive: true });
  const today = new Date().toISOString().slice(0, 10);
  for (const region of wanted) {
    const country = itemsOf(region);
    if (!country.length) throw new Error(`${region}: is not a territory`);
    const byHand = new Set(
      listed.flatMap((own) => (own.region === region && own.entry.wikidata ? [own.entry.wikidata] : [])),
    );
    const others = new Set(listed.flatMap(({ entry }) => (entry.wikidata ? [entry.wikidata] : [])));
    const known = await stationsIn(country, region, classes, [...byHand], (within[region] ?? []).flatMap(itemsOf));
    const all = merged(
      known.flatMap(([item, about]): [string, RawStation][] => {
        const entry = others.has(item) || !isIn(region, about) ? undefined : entryOf(about, region, classes, today);
        return entry && !complete[region]?.includes(entry.type) && fits(region, entry.position) ? [[item, entry]] : [];
      }),
      region,
      listed.filter((own) => own.region === region).map(({ entry }) => entry),
    );
    const unsure = known.flatMap(([, about]) =>
      isUnsure(about) ? (entryOf({ ...about, coded: true }, region, classes, today) ?? []) : [],
    );
    const isWhole = (stations: RawStation[], open: RawStation[]) =>
      open.length <= (stations.length + open.length) * mostUnsure &&
      (stations.length >= fewest || stations.length * 2 >= known.length);
    const isMetro = ({ type }: RawStation) => type === 'metro';
    const whole =
      accept ||
      isWhole(
        all.map(([, entry]) => entry),
        unsure,
      );
    const found = whole ? all : all.filter(([, entry]) => isMetro(entry));
    if (
      !byHand.size &&
      (whole
        ? !all.length
        : found.length < fewest ||
          !isWhole(
            found.map(([, entry]) => entry),
            unsure.filter(isMetro),
          ))
    ) {
      console.log(`${region}: left out, ${all.length} in use and ${unsure.length} without a state`);
      continue;
    }
    const file = join(root, `${region}.json`);
    const before = existsSync(file) ? Object.keys(JSON.parse(readFileSync(file, 'utf8'))).length : undefined;
    const lines = [
      ...found,
      ...known.flatMap(([item, { links }]) => (byHand.has(item) ? [[item, { links }] as const] : [])),
    ]
      .sort(([a], [b]) => Number(a.slice(1)) - Number(b.slice(1)))
      .map(([item, entry]) => `  ${JSON.stringify(item.toLowerCase())}: ${JSON.stringify(entry)}`);
    if (!accept && before && Math.abs(lines.length - before) > before * largestChange)
      throw new Error(`${region}: ${before} became ${lines.length}. Pass --accept once that is confirmed.`);
    await replace(file, `{\n${lines.join(',\n')}\n}\n`);
    console.log(`${region}: ${found.length} of ${known.length}${whole ? '' : ', metro only'}`);
  }
}
