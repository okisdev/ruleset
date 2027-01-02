import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Brand, BrandType, Named, Owner } from '../formats.ts';
import { textsOf } from '../languages.ts';
import { tradeOf } from './descriptions.ts';
import { loadIcons } from './icons.ts';
import { loadPhones } from './phones.ts';
import { checkStatements } from './statements.ts';
import { isTerritory } from './territories.ts';
import { type Checks, domain, isId, isList, isText, nameError } from './validation.ts';

/** A brand of the directory, before routing adds the list and the region of its service. */
export interface Listing extends Omit<Brand, 'subcategory' | 'region'> {
  /** Territories it serves that its phones, networks and codes do not show. */
  regions: string[];
}
export type Directory = ReturnType<typeof loadDirectory>;

const categories = [
  'ai',
  'cloud',
  'developer',
  'finance',
  'gaming',
  'lifestyle',
  'music',
  'news',
  'platform',
  'productivity',
  'shopping',
  'social',
  'storage',
  'video',
];
const fields = ['names', 'owner', 'category', 'type', 'about', 'aliases', 'domains', 'regions', 'statements'];

function loadTypes(file: string, { fail, keys }: Checks) {
  const types: BrandType[] = JSON.parse(readFileSync(file, 'utf8'));
  const ids = new Set<string>();
  for (const type of types) {
    if (!keys(type, ['id', 'names'], `type ${type?.id}`)) continue;
    if (!isId(type.id)) fail(`type ${String(type.id)}: needs an id`);
    const error = nameError(type);
    if (error) fail(`type ${type.id}: ${error}`);
    if (ids.has(type.id)) fail(`type ${type.id}: listed twice`);
    ids.add(type.id);
  }
  return types;
}

function loadOwners(file: string, { fail, keys }: Checks) {
  const owners: Owner[] = [];
  for (const [id, entry] of Object.entries<Named>(JSON.parse(readFileSync(file, 'utf8')))) {
    if (!keys(entry, ['names'], `owner ${id}`)) continue;
    if (!isId(id)) fail(`owner ${String(id)}: needs an id`);
    const error = nameError(entry);
    if (error) fail(`owner ${id}: ${error}`);
    owners.push({ id, ...entry });
  }
  return owners.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Every description needs its English, by what the brand does. */
function checkTrades(brands: Listing[], trades: Record<string, string>, { fail }: Checks) {
  const used = new Set<string>();
  for (const { id, about, names, aliases = [] } of brands) {
    if (about === undefined) continue;
    if ([...textsOf({ names }), ...aliases].includes(about)) fail(`brand ${id}: about says what it does, not its name`);
    const trade = tradeOf(about);
    used.add(trade);
    if (!isText(trades[trade])) fail(`brand ${id}: data/trades.json has no English for ${trade}`);
  }
  for (const trade of Object.keys(trades))
    if (!used.has(trade)) fail(`data/trades.json: no brand is described as ${trade}`);
}

/** Reads the brands with their owners, types, phone numbers and icons. */
export function loadDirectory(directory: string, checks: Checks) {
  const { fail, keys } = checks;
  const types = loadTypes(join(directory, 'types.json'), checks);
  const owners = loadOwners(join(directory, 'owners.json'), checks);
  const phones = loadPhones(directory, checks);
  const icons = loadIcons(join(directory, 'icons'), checks);
  const typeIds = new Set(types.map(({ id }) => id));
  const members = new Map(owners.map(({ id }) => [id, 0]));
  const aliasOwner = new Map<string, string>();
  const domainOwner = new Map<string, string>();
  const brands: Listing[] = [];

  for (const file of readdirSync(join(directory, 'brands'))) {
    const id = file.slice(0, -'.json'.length);
    if (!file.endsWith('.json') || !isId(id)) {
      fail(`data/brands/${file}: must be named <id>.json with a lowercase kebab case id`);
      continue;
    }
    const where = `brand ${id}`;
    const entry: Omit<Listing, 'id'> = JSON.parse(readFileSync(join(directory, 'brands', file), 'utf8'));
    if (!keys(entry, fields, where)) continue;
    const { names, owner, category, type, about, aliases, domains, regions, statements } = entry;
    const error = nameError(entry);
    if (error) {
      fail(`${where}: ${error}`);
      continue;
    }
    if (owner !== undefined && !members.has(owner)) fail(`${where}: unknown owner ${owner}`);
    if (owner !== undefined) members.set(owner, (members.get(owner) ?? 0) + 1);
    if (!categories.includes(category)) fail(`${where}: unknown category ${category}`);
    if (type !== undefined && !typeIds.has(type)) fail(`${where}: unknown type ${type}`);
    if (about !== undefined && !isText(about)) fail(`${where}: about is one line of text`);
    if (aliases !== undefined && !isList(aliases, isText)) fail(`${where}: aliases must be distinct names`);
    else
      for (const alias of aliases ?? []) {
        const key = alias.toLowerCase();
        if (textsOf({ names }).some((value) => value.toLowerCase() === key))
          fail(`${where}: ${alias} is already its name`);
        if (aliasOwner.has(key)) fail(`${where}: ${alias} already belongs to ${aliasOwner.get(key)}`);
        aliasOwner.set(key, id);
      }
    if (domains !== undefined && !isList(domains, (value) => typeof value === 'string' && domain.test(value)))
      fail(`${where}: domains must be distinct lowercase domains`);
    else
      for (const value of domains ?? []) {
        if (domainOwner.has(value)) fail(`${where}: ${value} already belongs to ${domainOwner.get(value)}`);
        domainOwner.set(value, id);
      }
    if (regions !== undefined && !isList(regions, isTerritory))
      fail(`${where}: regions must be distinct territory codes`);
    if (!domains && !phones.has(id) && type === undefined) fail(`${where}: needs a domain, a phone number or a type`);
    brands.push({
      id,
      names,
      ...(owner ? { owner } : {}),
      category,
      domains: (domains ?? []).toSorted(),
      ...(type ? { type } : {}),
      ...(about ? { about } : {}),
      ...(aliases ? { aliases } : {}),
      ...(statements ? { statements } : {}),
      ...(phones.has(id) ? { phones: phones.get(id) } : {}),
      ...(icons.has(id) ? { icon: icons.get(id)!.path } : {}),
      regions: regions ?? [],
    });
  }
  brands.sort((a, b) => (a.id < b.id ? -1 : 1));

  for (const [id, count] of members) if (count < 2) fail(`owner ${id}: groups two or more brands`);
  const ids = new Set(brands.map(({ id }) => id));
  for (const id of phones.keys()) if (!ids.has(id)) fail(`phones: no brand is called ${id}`);
  for (const id of icons.keys()) if (!ids.has(id) && !members.has(id)) fail(`icons: no brand or owner is called ${id}`);
  checkStatements(brands, checks);
  const trades: Record<string, string> = JSON.parse(readFileSync(join(directory, 'trades.json'), 'utf8'));
  checkTrades(brands, trades, checks);
  return { types, owners, brands, icons, trades };
}
