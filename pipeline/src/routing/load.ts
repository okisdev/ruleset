import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Listing } from '../directory/brands.ts';
import { isRegion, regionName } from '../directory/territories.ts';
import { type Checks, isId, isText } from '../directory/validation.ts';
import { titleOf } from '../languages.ts';
import { networkRule } from '../networks/ranges.ts';
import {
  type Block,
  checkProtected,
  createList,
  type Definition,
  type List,
  policies,
  type Subcategory,
  unclaimedNames,
} from './lists.ts';
import { orderRegionLists, regionRuleError } from './regions.ts';
import { validRule } from './rules.ts';

type Rules = string[] | (string[] | Block)[];
/** How the service of a brand is routed. Its file is named after the brand. */
interface ServiceRules {
  subcategory?: string;
  region?: string;
  exit?: 'direct';
  routes?: Rules;
  lists?: Record<string, Rules>;
}

const listPath = /^[A-Za-z0-9]+(\/[A-Za-z0-9]+)*\.list$/;

function normalizeBlocks(value: Rules, where: string, fail: Checks['fail']): Block[] {
  if (!Array.isArray(value) || value.length === 0) {
    fail(`${where}: rules are required`);
    return [];
  }
  if (value.every((item) => typeof item === 'string')) return [{ rules: value }];
  return (value as (string[] | Block)[]).map((item) => (Array.isArray(item) ? { rules: item } : item));
}

/** Reads the lists in profile order and fills them with the rules of the services. */
export function loadRouting(directory: string, brands: Listing[], networks: Map<string, string[]>, checks: Checks) {
  const { fail, keys } = checks;
  const definitions: Definition[] = JSON.parse(readFileSync(join(directory, 'lists.json'), 'utf8'));
  if (!Array.isArray(definitions)) throw new Error('data/routing/lists.json: must be an array');
  const listByPath = new Map<string, List>();
  const declaredPaths = new Set<string>();
  const subcategories = new Map<string, Subcategory>();
  const generatedRules = new Map<string, string>();
  const legacyLists = new Map<string, List>();

  function addBlock(list: List, block: Block, where: string, owner?: string) {
    const { path } = list;
    if (owner !== undefined && list.kind === 'policy') fail(`${where}: ${path} is a policy list and owns its rules`);
    if (!keys(block, ['note', 'rules'], `${where} ${path}`)) return;
    if (block.note !== undefined && !isText(block.note)) fail(`${where} ${path}: a note is one line of text`);
    if (!Array.isArray(block.rules) || !block.rules.length) return fail(`${where} ${path}: a block needs rules`);
    for (const rule of block.rules) {
      const error = list.kind === 'region' ? regionRuleError(rule) : undefined;
      if (error) {
        fail(`${where} ${path}: ${error}`);
        continue;
      }
      if (!validRule(rule)) {
        fail(`${where} ${path}: ${rule} is not a valid rule; address rules carry no-resolve`);
        continue;
      }
      if (list.rules.has(rule)) fail(`${where}: ${rule} appears twice in ${path}`);
      list.rules.add(rule);
      if (list.kind === 'region') {
        const previous = generatedRules.get(rule);
        if (previous && previous !== path) fail(`${where}: ${rule} appears in both ${previous} and ${path}`);
        generatedRules.set(rule, path);
      }
    }
    list.blocks.push({ ...block, owner });
  }

  for (const definition of definitions) {
    const fields =
      definition?.kind === 'region' ? ['subcategory', 'zh', 'legacy'] : ['policy', 'policySuffix', 'blocks'];
    if (!keys(definition, ['path', 'title', 'kind', 'sni', 'intro', 'header', ...fields], `list ${definition?.path}`))
      continue;
    const {
      path,
      title,
      kind,
      policy,
      sni = false,
      policySuffix,
      intro,
      header,
      blocks = [],
      subcategory,
      zh,
    } = definition;
    if (typeof path !== 'string' || !listPath.test(path))
      fail(`${path}: a list path is relative, has no dot segments and ends in .list`);
    if (declaredPaths.has(path)) fail(`${path}: listed twice`);
    declaredPaths.add(path);
    if (!isText(title)) fail(`${path}: title is one line of text`);
    if (!['policy', 'service', 'region'].includes(kind)) fail(`${path}: kind must be policy, service or region`);
    if (typeof sni !== 'boolean') fail(`${path}: sni must be a boolean`);
    if (policySuffix !== undefined && !(isText(policySuffix) && /^(, | )\S/.test(policySuffix))) {
      fail(`${path}: policySuffix must continue the policy phrase`);
    }
    if (intro !== undefined && !isText(intro)) fail(`${path}: intro is one line of text`);
    if (!Array.isArray(header) || !header.every(isText)) {
      fail(`${path}: header is a list of one line paragraphs`);
      continue;
    }
    if (kind === 'region') {
      if (!isId(subcategory)) fail(`${path}: subcategory must be a lowercase kebab case id`);
      if (subcategories.has(subcategory!)) fail(`${path}: subcategory ${subcategory} is declared twice`);
      if (zh !== undefined && !isText(zh)) fail(`${path}: zh is one line of text`);
      subcategories.set(subcategory!, { ...definition, lists: new Map() });
      continue;
    }
    if (!policy || !policies.has(policy)) {
      fail(`${path}: unknown policy ${policy}`);
      continue;
    }
    const list = createList({ ...definition, policy });
    listByPath.set(path, list);
    if (!Array.isArray(blocks)) fail(`${path}: blocks must be an array`);
    else
      for (const block of blocks) {
        if (block?.networks === undefined) addBlock(list, block, path);
        else if (block.rules !== undefined || !networks.has(block.networks))
          fail(`${path}: networks names a file of data/generated/networks and replaces the rules of a block`);
        else {
          const { networks: name, ...rest } = block;
          addBlock(list, { ...rest, rules: networks.get(name!)!.map(networkRule) }, path);
        }
      }
  }
  for (const { path, legacy } of subcategories.values()) {
    if (legacy === undefined || !keys(legacy, ['proxy', 'direct'], `${path} legacy`)) continue;
    for (const policy of ['proxy', 'direct'] as const) {
      const output = legacy[policy];
      if (typeof output !== 'string' || !listPath.test(output)) {
        fail(`${path}: legacy.${policy} must be a relative .list path`);
      } else if (declaredPaths.has(output)) {
        fail(`${output}: legacy path is already declared`);
      } else if (legacyLists.has(output)) {
        if (legacyLists.get(output)!.policy !== policy) fail(`${output}: conflicting legacy policies`);
      } else {
        legacyLists.set(
          output,
          createList({
            path: output,
            title: `Legacy ${policy} rules`,
            kind: 'legacy',
            policy,
            header: ['This path remains available until profiles reference the region lists.'],
          }),
        );
      }
    }
  }
  checks.finish();

  function addServiceBlock(path: string | null, block: Block, where: string, id: string, service: ServiceRules) {
    if (path !== null) {
      const list = listByPath.get(path);
      if (!list) return fail(`${where}: unknown list ${path}`);
      return addBlock(list, block, where, id);
    }
    const entry = subcategories.get(service.subcategory!)!;
    const region = service.exit === 'direct' ? null : service.region!;
    if (!entry.lists.has(region)) {
      const path = `${entry.path.slice(0, -5)}/${region?.toUpperCase() ?? 'Direct'}.list`;
      if (declaredPaths.has(path) || legacyLists.has(path))
        return fail(`${where}: generated list ${path} is already declared`);
      const title = region ? `${entry.title} in ${regionName(region)}` : `${entry.title}, direct`;
      entry.lists.set(region, createList({ ...entry, path, title, policy: region ? 'region' : 'direct', region }));
    }
    addBlock(entry.lists.get(region)!, block, where, id);
  }

  const known = new Map(brands.map((brand) => [brand.id, brand]));
  const placements = new Map<string, Pick<ServiceRules, 'subcategory' | 'region'>>();
  for (const file of readdirSync(join(directory, 'services')).sort()) {
    const id = file.slice(0, -'.json'.length);
    const where = `service ${id}`;
    const brand = known.get(id);
    if (!file.endsWith('.json') || !brand) {
      fail(`data/routing/services/${file}: no brand is called ${id}`);
      continue;
    }
    const service: ServiceRules = JSON.parse(readFileSync(join(directory, 'services', file), 'utf8'));
    if (!keys(service, ['subcategory', 'region', 'exit', 'routes', 'lists'], where)) continue;
    const { subcategory, region, exit, routes } = service;
    if (subcategory === undefined) {
      if (region !== undefined) fail(`${where}: region requires a subcategory`);
      if (exit !== undefined) fail(`${where}: exit requires a subcategory`);
      if (routes !== undefined) fail(`${where}: routes require a subcategory`);
    } else {
      if (!subcategories.has(subcategory)) fail(`${where}: undeclared subcategory ${subcategory}`);
      if (!isRegion(region!)) fail(`${where}: region must be a lowercase ISO 3166-1 alpha-2 code`);
      if (routes === undefined) fail(`${where}: subcategory requires routes`);
      placements.set(id, { subcategory, region });
    }
    if (exit !== undefined && exit !== 'direct') fail(`${where}: exit must be direct`);
    const destinations: [path: string | null, rules: Rules][] = Object.entries(service.lists ?? {});
    if (routes !== undefined && subcategories.has(subcategory!) && isRegion(region!)) destinations.push([null, routes]);
    for (const [path, value] of destinations) {
      for (const block of normalizeBlocks(value, `${where} ${path ?? 'routes'}`, fail)) {
        addServiceBlock(path, block, where, id, service);
        for (const rule of Array.isArray(block?.rules) ? block.rules : []) {
          const [type, name] = String(rule).split(',');
          if (type !== 'DOMAIN' && type !== 'DOMAIN-SUFFIX') continue;
          if (!brand.domains.some((domain) => name === domain || name.endsWith(`.${domain}`)))
            fail(`${where}: add ${name} to the domains of data/brands/${id}.json`);
        }
      }
    }
  }
  checks.finish();

  const domainOwner = new Map(brands.flatMap(({ id, domains }) => domains.map((name) => [name, id] as const)));
  const lists = definitions.flatMap(({ kind, path, subcategory }) =>
    kind === 'region' ? orderRegionLists(subcategories.get(subcategory!)!.lists) : listByPath.get(path)!,
  );
  for (const list of lists) {
    const legacy = subcategories.get(list.subcategory!)?.legacy;
    if (!legacy) continue;
    const policy = list.region === null || list.region === 'cn' ? 'direct' : 'proxy';
    const output = legacyLists.get(legacy[policy])!;
    output.blocks.push(...list.blocks);
    for (const rule of list.rules) output.rules.add(rule);
  }
  lists.push(...legacyLists.values());
  const unclassified = unclaimedNames(lists, domainOwner);
  const brandNames = new Map(brands.map((brand) => [brand.id, titleOf(brand, 'en')]));
  for (const list of lists) {
    if (!list.blocks.length && list.kind !== 'legacy') fail(`${list.path}: no rules`);
    const owned = list.blocks.filter((block) => block.owner);
    const named = new Set(owned.map((block) => block.owner)).size > 1;
    list.blocks = [...owned, ...list.blocks.filter((block) => !block.owner)].map(({ owner, note, rules }) => {
      if (named && owner) {
        const name = brandNames.get(owner);
        note = note ? `${name}. ${note}` : name;
      }
      return { note, rules };
    });
  }
  const protectedText = readFileSync(join(directory, 'protected.json'), 'utf8');
  checkProtected(JSON.parse(protectedText), lists, checks);
  const declared = [...subcategories].map(([id, { title: name, zh }]) => ({
    id,
    names: { en: name, ...(zh ? { 'zh-Hans': zh } : {}) },
  }));
  return { lists, subcategories: declared, placements, protectedText, unclassified };
}
