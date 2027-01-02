import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isTerritory, readTerritories } from './directory/territories.ts';
import { type Checks, domain, isDate, isOfficialSource, isText, pairError } from './directory/validation.ts';
import type { Brand, City, Organization, OrganizationKind } from './formats.ts';
import { titleOf } from './languages.ts';
import { localTo } from './spelling.ts';
import { cityReader } from './networks/places.ts';
import { positionError } from './subjects/subject.ts';

/** What a file in `generated/` holds for an organization, before its city and brand are matched. */
export interface RawOrganization extends Omit<Organization, 'id' | 'region' | 'city' | 'brand'> {
  /** How many wikis write about it. */
  links: number;
}
/** The organizations that the directory lists, with the type of the brands among them. */
export const organizationKinds: Record<OrganizationKind, string> = {
  universities: 'education',
  hospitals: 'healthcare',
};
/** The organizations of each territory and all of them, the best known first. */
export interface Organizations {
  places: Map<string, Organization[]>;
  all: Organization[];
}

/** A domain with more organizations than this is the one of a group, such as `nhs.uk`, and names none of them. */
const mostOnDomain = 5;
/** Words that say what an organization is and not which. */
const common = new Set([
  'hospital',
  'university',
  'health',
  'medical',
  'center',
  'centre',
  'college',
  'institute',
  'national',
  'the',
  'and',
  'school',
  'clinic',
  'authority',
  'service',
  'system',
]);

/** Whether one of the names says no more than the brand does. `Mayo Clinic in Florida` is only a part of Mayo Clinic. */
export function isCalledLike(brand: Pick<Brand, 'names' | 'aliases'>, names: string[]) {
  const words = (text: string) => (text.toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter((word) => !common.has(word));
  const own = new Set([titleOf(brand, 'en'), ...(brand.aliases ?? [])].flatMap(words));
  return names.map(words).some((parts) => parts.length > 0 && parts.every((word) => own.has(word)));
}

const fields = ['names', 'aliases', 'place', 'position', 'near', 'domains', 'url', 'established', 'links'];

export function loadOrganizations(
  directory: string,
  name: string,
  { brands, cities }: { brands: Pick<Brand, 'id' | 'names' | 'aliases' | 'type' | 'domains'>[]; cities: City[] },
  type: string,
  checks: Checks,
): Organizations {
  const { fail, keys } = checks;
  const folder = `generated/${name}`;
  if (!existsSync(join(directory, folder))) return { places: new Map(), all: [] };
  if (!isDate(JSON.parse(readFileSync(join(directory, `${folder}.json`), 'utf8')).date))
    fail(`data/${folder}.json: needs the date of the registry`);
  const cityAt = cityReader(cities);
  const brandOf = new Map(
    brands.filter((brand) => brand.type === type).flatMap((brand) => brand.domains.map((own) => [own, brand])),
  );
  const found: { entry: Organization; links: number }[] = [];
  const seen = new Set<string>();
  const listed = [...readTerritories<RawOrganization>(directory, folder, checks, isTerritory)];
  const sharing = new Map<string, number>();
  for (const own of listed.flatMap(({ entry }) => entry.domains ?? [])) sharing.set(own, (sharing.get(own) ?? 0) + 1);
  for (const { region, key: id, entry, where } of listed) {
    if (!keys(entry, fields, where)) continue;
    const { links, position, near, domains: known = [], aliases = [], url, ...rest } = entry;
    const domains = known.filter((own) => sharing.get(own)! <= mostOnDomain);
    if (!/^0[a-z0-9]{8}$/.test(id)) fail(`${where}: is not an ID of the registry`);
    if (seen.has(id)) fail(`${where}: stands in two territories`);
    seen.add(id);
    if (![rest.place, ...aliases].every(isText)) fail(`${where}: needs its place and aliases in one line`);
    if (!domains.every((own) => domain.test(own))) fail(`${where}: ${domains.join(', ')} are not all domains`);
    if (url !== undefined && !isOfficialSource(url)) fail(`${where}: url is an https address`);
    const error = pairError(rest.names) ?? positionError(position);
    if (error) fail(`${where}: ${error}`);
    const city = cityAt(region, rest.place, position);
    const brand = domains
      .map((own) => brandOf.get(own))
      .find((brand) => brand && isCalledLike(brand, [titleOf(rest, 'en'), ...aliases]))?.id;
    const { established, names, place } = rest;
    found.push({
      links,
      entry: {
        id,
        region,
        names,
        ...localTo(region),
        place,
        ...(aliases.length ? { aliases } : {}),
        ...(city ? { city } : {}),
        position,
        ...(near ? { near } : {}),
        ...(domains.length ? { domains } : {}),
        ...(url ? { url } : {}),
        ...(established ? { established } : {}),
        ...(brand ? { brand } : {}),
      },
    });
  }
  /* A campus abroad shares the domain of its university, which is the better known. */
  const main = new Map<string, { entry: Organization; links: number }>();
  for (const own of found) {
    const { brand } = own.entry;
    if (!brand) continue;
    const other = main.get(brand);
    const [less, more] = other && other.links >= own.links ? [own, other] : [other, own];
    delete less?.entry.brand;
    main.set(brand, more);
  }
  const all = found
    .map((own) => ({ ...own, title: titleOf(own.entry, 'en') }))
    .sort((a, b) => b.links - a.links || (a.title < b.title ? -1 : 1))
    .map(({ entry }) => entry);
  return { places: Map.groupBy(all, ({ region }) => region), all };
}

/** One file for each territory, and one with every name for a search. */
export function organizationFiles(name: string, { places, all }: Organizations) {
  const files = new Map<string, string>();
  for (const [region, entries] of places)
    files.set(`catalog/${name}/${region}.json`, `${JSON.stringify({ [name]: entries }, null, 2)}\n`);
  if (all.length)
    files.set(
      `catalog/${name}/names.json`,
      JSON.stringify({
        [name]: all.map(({ id, region, names, local, aliases, domains, brand }) => ({
          id,
          region,
          names,
          local,
          aliases,
          domains,
          brand,
        })),
      }),
    );
  return files;
}
