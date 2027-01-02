import { program, replace } from '@okisdev/foundation/node';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Converter as Traditional } from 'opencc-js/cn2t';
import { Converter as Simplified } from 'opencc-js/t2cn';
import { isTerritory } from '../directory/territories.ts';
import { download, downloadTo } from '../download.ts';
import { kilometers } from '../distance.ts';
import { data } from '../paths.ts';
import type { Names, OrganizationKind } from '../formats.ts';
import { signsOf } from '../languages.ts';
import { namesOf } from '../spelling.ts';
import type { RawOrganization } from '../organizations.ts';
import { round } from './crawl.ts';
import { ask, last } from './wikidata.ts';

/** A record of the Research Organization Registry. */
export interface Registered {
  id: string;
  status: string;
  types: string[];
  established: number | null;
  domains: string[];
  names: { value: string; lang: string | null; types: string[] }[];
  links: { type: string; value: string }[];
  external_ids: { type: string; preferred: string | null; all: string[] }[];
  locations: { geonames_details: { country_code: string; lat: number; lng: number; name: string } }[];
}
/** What Wikidata says about one of them. */
export interface Known {
  classes: string[];
  gone?: boolean;
  position?: [number, number];
  labels: Partial<Record<'zh' | 'zh-hans' | 'zh-hant' | 'zh-hk' | 'zh-tw', string>>;
  /** How many wikis write about it, which puts them in order. */
  links: number;
}

interface Kind {
  /** Its type in the registry. */
  type: string;
  /** The class of Wikidata, and those under it that are something else. */
  root: string;
  other: string[];
  /** What the name of one says when Wikidata does not know it. */
  called: RegExp;
  not: RegExp;
}
export const kinds: Record<OrganizationKind, Kind> = {
  universities: {
    type: 'education',
    root: 'Q38723',
    other: ['Q180958', 'Q1075106', 'Q2680291'],
    called: /^(the )?universi|\buniversi(ty|té|dade?|dad|tät|teit|tas|tet|ta|tà)$|\buniversity of\b|大学$|大學$/i,
    not: /hospital|press\b|librar|school district|high school|clinic|foundation|association|network|consortium|\bcent(er|re)\b|institute (of|for)|system$|college of|school of|faculty|department/i,
  },
  hospitals: {
    type: 'healthcare',
    root: 'Q16917',
    other: ['Q1706476', 'Q60856723', 'Q2473971', 'Q6953133', 'Q64578911'],
    called:
      /\bhospitals?\b|\bh[oô]pital\b|\bospedale\b|\bkrankenhaus\b|\bklinikum\b|\bziekenhuis\b|\bsjukhus\b|\bsykehus\b|\bszpital\b|\bnemocnice\b|医院|醫院|病院|병원/i,
    not: /association|federation|foundation|network|authority|trust\b|\bsystem\b|department|research|school|college|society|council|alliance|\bunit\b|group|division|laborator|hospitals\b|services|corporation|company|veterinary|animal/i,
  },
};

const releases = 'https://api.github.com/repos/ror-community/ror-data/contents';
const dump = 'https://raw.githubusercontent.com/ror-community/ror-data/main/';
const batch = 350;
const largestChange = 0.2;
/** Kilometers from the city that the registry names, beyond which a position is not that of the organization. */
const farthest = 100;

const toTraditional = Traditional({ from: 'cn', to: 'hk' });
const toSimplified = Simplified({ from: 'hk', to: 'cn' });
const tidy = (text: string) => text.replace(/[\s|]+/g, ' ').trim();
const isHan = (text: string) => /\p{Script=Han}/u.test(text) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);

async function knownOf(items: string[]) {
  const known = new Map<string, Known>();
  const chunks = Array.from({ length: Math.ceil(items.length / batch) }, (_, index) =>
    items.slice(index * batch, (index + 1) * batch),
  );
  const languages = ['zh', 'zh-hans', 'zh-hant', 'zh-hk'] as const;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let chunk = chunks.shift(); chunk; chunk = chunks.shift()) {
        const rows = await ask(`SELECT ?i (SAMPLE(?c) AS ?at) (SAMPLE(?e) AS ?end) (SAMPLE(?s) AS ?links)
          (GROUP_CONCAT(DISTINCT ?p; separator=" ") AS ?classes)
          ${languages.map((_, index) => `(SAMPLE(?l${index}) AS ?n${index})`).join(' ')}
          WHERE { VALUES ?i { ${chunk.map((item) => `wd:${item}`).join(' ')} }
          OPTIONAL { ?i wdt:P31 ?p } OPTIONAL { ?i wdt:P625 ?c } OPTIONAL { ?i wdt:P576 ?e }
          OPTIONAL { ?i wikibase:sitelinks ?s }
          ${languages.map((language, index) => `OPTIONAL { ?i rdfs:label ?l${index} FILTER(LANG(?l${index}) = "${language}") }`).join(' ')}
          } GROUP BY ?i`);
        for (const row of rows) {
          const at = /^Point\((\S+) (\S+)\)$/.exec(row.at?.value ?? '');
          known.set(last(row.i!.value), {
            classes: (row.classes?.value ?? '').split(' ').filter(Boolean).map(last),
            ...(row.end ? { gone: true } : {}),
            ...(at ? { position: [round(Number(at[1])), round(Number(at[2]))] } : {}),
            labels: Object.fromEntries(
              languages.flatMap((language, index) =>
                row[`n${index}`] ? [[language, tidy(row[`n${index}`]!.value)]] : [],
              ),
            ),
            links: Number(row.links?.value ?? 0),
          });
        }
      }
    }),
  );
  return known;
}

export const itemOf = ({ external_ids }: Pick<Registered, 'external_ids'>) => {
  const id = external_ids.find(({ type }) => type === 'wikidata');
  return id && (id.preferred ?? id.all[0]);
};

/** The Chinese names, from the registry or Wikidata. One script is turned into the other when only one is known. */
export function chineseOf({ names }: Pick<Registered, 'names'>, labels: Known['labels'], region: string): Names {
  const own = names.find(({ lang, value }) => lang?.startsWith('zh') && isHan(value))?.value;
  const written = [labels['zh-hans'], labels.zh, own, labels['zh-hant'], labels['zh-hk'], labels['zh-tw']].filter(
    (name): name is string => Boolean(name) && isHan(name!),
  );
  const abroad = ['hk', 'mo', 'tw'].includes(region);
  /* The plain label is in either script. */
  const plain = labels.zh && toSimplified(labels.zh) !== labels.zh ? labels.zh : undefined;
  const traditional = [labels['zh-hk'], labels['zh-hant'], labels['zh-tw'], plain, abroad ? own : undefined].find(
    (name) => name && isHan(name),
  );
  if (!written.length) return {};
  return {
    'zh-Hans': toSimplified(tidy(written[0])),
    'zh-Hant': tidy(traditional ?? toTraditional(toSimplified(written[0]))),
  };
}

const host = (url: string) => (URL.canParse(url) ? new URL(url).hostname.replace(/^www\d?\./, '') : undefined);

/** The entry of a record, or nothing when it is of another kind, closed or without a place. */
export function entryOf(record: Registered, known: Known | undefined, kind: Kind, classes: Set<string>) {
  const { id, status, types, names, links, domains, locations, established } = record;
  if (status !== 'active' || !types.includes(kind.type) || known?.gone) return;
  const main = names.find(({ types }) => types.includes('ror_display'))!;
  const english = names.find(({ lang, types }) => lang === 'en' && types.includes('label')) ?? main;
  const meant = known?.classes.some((name) => classes.has(name)) ?? false;
  const said = names.some(({ value, types }) => types.includes('label') && kind.called.test(value));
  if (
    /veterinar|\banimal\b/i.test(main.value) ||
    (!meant && !(said && !kind.not.test(names.map(({ value }) => value).join('\n'))))
  )
    return;
  const { country_code, lat, lng, name: city } = locations[0]?.geonames_details ?? {};
  const region = country_code?.toLowerCase();
  if (!region || !isTerritory(region)) return;
  const chinese = chineseOf(record, known?.labels ?? {}, region);
  const site = links.find(({ type }) => type === 'website')?.value.replace(/^http:/, 'https:');
  /* The registry holds names in other languages too, such as a Spanish one in the United States. */
  const [spoken] = signsOf(region);
  const local = names.find(
    ({ lang, value, types }) =>
      types.includes('label') && lang === spoken.split('-')[0] && lang !== 'en' && value !== english.value,
  )?.value;
  const called: Names = {
    ...namesOf({ name: tidy(english.value) }, region),
    ...chinese,
  };
  if (local) called[spoken] ??= tidy(local);
  const taken = new Set(Object.values(called));
  const aliases = [
    ...new Set([
      ...(local ? [tidy(local)] : []),
      ...names
        .filter(({ types, value }) => (types.includes('acronym') || types.includes('alias')) && value.trim().length > 1)
        .map(({ value }) => tidy(value)),
    ]),
  ].filter((name) => !taken.has(name));
  const hosts = [...new Set([...domains, ...(site ? [host(site)] : [])])].filter((name) => name !== undefined);
  const own = hosts.filter((name) => !hosts.some((other) => name.endsWith(`.${other}`)));
  const center: [number, number] = [round(lng), round(lat)];
  /* Wikidata puts some at another campus or at the wrong place. */
  const exact = known?.position && kilometers(known.position, center) < farthest ? known.position : undefined;
  const entry: RawOrganization = {
    names: called,
    ...(aliases.length ? { aliases: aliases.slice(0, 5) } : {}),
    place: tidy(city),
    position: exact ?? center,
    ...(exact ? {} : { near: true }),
    ...(own.length ? { domains: own.slice(0, 5) } : {}),
    ...(site && URL.canParse(site) ? { url: site } : {}),
    ...(established ? { established } : {}),
    links: known?.links ?? 0,
  };
  return { region, id: last(id), entry };
}

if (import.meta.main) {
  const accept = process.argv.includes('--accept');
  const wanted = process.argv.slice(2).filter((name) => !name.startsWith('--'));
  const listed: { name: string }[] = JSON.parse(String(await download(releases)));
  const [{ name: release, date }] = listed
    .flatMap(({ name }) => {
      const date = /-(\d{4}-\d{2}-\d{2})-ror-data\.zip$/.exec(name)?.[1];
      return date ? [{ name, date }] : [];
    })
    .sort((a, b) => b.date.localeCompare(a.date));
  const folder = mkdtempSync(join(tmpdir(), 'organizations-'));
  let registry: Registered[];
  try {
    await downloadTo(`${dump}${release}`, join(folder, 'data.zip'));
    await program('unzip', ['-q', 'data.zip', '*.json'], { directory: folder, within: 120_000, limit: 64 * 1024 });
    registry = JSON.parse(
      readFileSync(
        join(
          folder,
          readdirSync(folder).find((name) => name.endsWith('.json'))!,
        ),
        'utf8',
      ),
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  for (const [name, kind] of Object.entries(kinds)) {
    if (wanted.length && !wanted.includes(name)) continue;
    const members = registry.filter(({ status, types }) => status === 'active' && types.includes(kind.type));
    const known = await knownOf([...new Set(members.map(itemOf).filter((item) => item !== undefined))]);
    const classes = new Set(
      (await ask(`SELECT DISTINCT ?c WHERE { ?c wdt:P279* wd:${kind.root} }`)).map(({ c }) => last(c!.value)),
    );
    for (const other of kind.other) classes.delete(other);
    const found = members.flatMap((record) => entryOf(record, known.get(itemOf(record) ?? ''), kind, classes) ?? []);
    const root = join(data, 'generated', name);
    const version = join(data, `generated/${name}.json`);
    const before = existsSync(version) ? JSON.parse(readFileSync(version, 'utf8')).total : undefined;
    if (!accept && before && Math.abs(found.length - before) > before * largestChange)
      throw new Error(`${name}: ${before} became ${found.length}. Pass --accept once that is confirmed.`);
    rmSync(root, { recursive: true, force: true });
    mkdirSync(root, { recursive: true });
    for (const [region, entries] of Map.groupBy(found, ({ region }) => region)) {
      const lines = entries
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .map(({ id, entry }) => `  ${JSON.stringify(id)}: ${JSON.stringify(entry)}`);
      await replace(join(root, `${region}.json`), `{\n${lines.join(',\n')}\n}\n`);
    }
    await replace(version, `${JSON.stringify({ release, date, total: found.length }, null, 2)}\n`);
    console.log(`${name}: ${found.length}`);
  }
}
