import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadBrands } from './brands.mjs';
import { loadCatalog, unclaimedNames } from './catalog.mjs';
import { createHostMatcher } from './matcher.mjs';
import { orderRegionLists, regionName, regionRuleError } from './regions.mjs';
import { domain, validRule } from './rules.mjs';
import { isId, isText, validation } from './validation.mjs';

const listPath = /^[A-Za-z0-9]+(\/[A-Za-z0-9]+)*\.list$/;
const policies = new Map([
  ['direct', 'DIRECT'],
  ['direct-or-proxy', 'DIRECT or a proxy policy'],
  ['proxy', 'a proxy policy'],
  ['mainland', 'a mainland policy'],
  ['reject', 'a reject policy'],
  ['ai', 'an AI policy'],
  ['streaming', 'a streaming policy'],
  ['gaming', 'a gaming policy'],
]);

function createList({ path, title, kind, policy, sni = false, policySuffix = '', intro, header, subcategory, region }) {
  const expectation = policy === 'region'
    ? `a policy that exits in ${regionName(region)}, or DIRECT where the gateway sits in ${regionName(region)}`
    : policies.get(policy);
  const opening = `Expects ${expectation}${policySuffix}.`;
  return {
    path, title, kind, policy, sni,
    ...(subcategory !== undefined ? { subcategory, region } : {}),
    header: [intro ? `${opening} ${intro}` : opening, ...header],
    blocks: [],
    rules: new Set(),
  };
}

function checkProtected(entries, lists, { fail, keys }) {
  if (!Array.isArray(entries)) return fail('source/protected.json: must be an array');
  const matchers = new Map(lists.map((list) => [list.path, createHostMatcher([list])]));
  for (const [index, entry] of entries.entries()) {
    const where = `source/protected.json[${index}]`;
    if (!keys(entry, ['host', 'list', 'reason'], where)) continue;
    if (!isText(entry.reason)) fail(`${where}: reason is required`);
    if (typeof entry.host !== 'string' || !domain.test(entry.host)) {
      fail(`${where}: host must be a domain`);
      continue;
    }
    for (const [path, match] of matchers) {
      if (!path.startsWith('Library/Reject/')) continue;
      const hit = match(entry.host);
      if (hit) fail(`${where}: ${entry.host} is protected but ${path} rejects it with ${hit.rule}`);
    }
    if (entry.list !== undefined) {
      if (!matchers.has(entry.list)) fail(`${where}: ${entry.list} is not a list`);
      else if (!matchers.get(entry.list)(entry.host)) fail(`${where}: ${entry.list} does not match ${entry.host}`);
    }
  }
}

export function loadSource(directory) {
  const checks = validation();
  const { fail, keys } = checks;
  const definitions = JSON.parse(readFileSync(join(directory, 'lists.json'), 'utf8'));
  if (!Array.isArray(definitions)) throw new Error('source/lists.json: must be an array');
  const listByPath = new Map();
  const declaredPaths = new Set();
  const subcategories = new Map();
  const generatedRules = new Map();
  const legacyLists = new Map();

  function addBlock(list, block, where, owner) {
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
    const fields = definition?.kind === 'region' ? ['subcategory', 'zh', 'legacy'] : ['policy', 'policySuffix', 'blocks'];
    if (!keys(definition, ['path', 'title', 'kind', 'sni', 'intro', 'header', ...fields], `list ${definition?.path}`)) continue;
    const { path, title, kind, policy, sni = false, policySuffix, intro, header, blocks = [], subcategory, zh } = definition;
    if (typeof path !== 'string' || !listPath.test(path)) fail(`${path}: a list path is relative, has no dot segments and ends in .list`);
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
      if (subcategories.has(subcategory)) fail(`${path}: subcategory ${subcategory} is declared twice`);
      if (zh !== undefined && !isText(zh)) fail(`${path}: zh is one line of text`);
      subcategories.set(subcategory, { ...definition, lists: new Map() });
      continue;
    }
    if (!policies.has(policy)) {
      fail(`${path}: unknown policy ${policy}`);
      continue;
    }
    const list = createList(definition);
    listByPath.set(path, list);
    if (!Array.isArray(blocks)) fail(`${path}: blocks must be an array`);
    else for (const block of blocks) addBlock(list, block, path);
  }
  for (const { path, legacy } of subcategories.values()) {
    if (legacy === undefined || !keys(legacy, ['proxy', 'direct'], `${path} legacy`)) continue;
    for (const policy of ['proxy', 'direct']) {
      const output = legacy[policy];
      if (typeof output !== 'string' || !listPath.test(output)) {
        fail(`${path}: legacy.${policy} must be a relative .list path`);
      } else if (declaredPaths.has(output)) {
        fail(`${output}: legacy path is already declared`);
      } else if (legacyLists.has(output)) {
        if (legacyLists.get(output).policy !== policy) fail(`${output}: conflicting legacy policies`);
      } else {
        legacyLists.set(output, createList({
          path: output, title: `Legacy ${policy} rules`, kind: 'legacy', policy,
          header: ['This path remains available until profiles reference the region lists.'],
        }));
      }
    }
  }
  checks.finish();

  function addServiceBlock(path, block, where, service) {
    if (path !== null) {
      const list = listByPath.get(path);
      if (!list) return fail(`${where}: unknown list ${path}`);
      return addBlock(list, block, where, service.id);
    }
    const entry = subcategories.get(service.subcategory);
    const region = service.exit === 'direct' ? null : service.region;
    if (!entry.lists.has(region)) {
      const path = `${entry.path.slice(0, -5)}/${region?.toUpperCase() ?? 'Direct'}.list`;
      if (declaredPaths.has(path) || legacyLists.has(path)) return fail(`${where}: generated list ${path} is already declared`);
      const title = region ? `${entry.title} in ${regionName(region)}` : `${entry.title}, direct`;
      entry.lists.set(region, createList({ ...entry, path, title, policy: region ? 'region' : 'direct', region }));
    }
    addBlock(entry.lists.get(region), block, where, service.id);
  }

  const { catalog, domainOwner } = loadCatalog(join(directory, 'services'), checks, subcategories, addServiceBlock);
  checks.finish();
  const lists = definitions.flatMap(({ kind, path, subcategory }) =>
    kind === 'region' ? orderRegionLists(subcategories.get(subcategory).lists) : listByPath.get(path));
  for (const list of lists) {
    const legacy = subcategories.get(list.subcategory)?.legacy;
    if (!legacy) continue;
    const policy = list.region === null || list.region === 'cn' ? 'direct' : 'proxy';
    const output = legacyLists.get(legacy[policy]);
    output.blocks.push(...list.blocks);
    for (const rule of list.rules) output.rules.add(rule);
  }
  lists.push(...legacyLists.values());
  const protectedText = readFileSync(join(directory, 'protected.json'), 'utf8');
  checkProtected(JSON.parse(protectedText), lists, checks);
  const brands = loadBrands(directory, catalog, checks);
  const unclassified = unclaimedNames(lists, domainOwner);
  const serviceNames = new Map(catalog.services.map((service) => [service.id, service.name]));
  for (const list of lists) {
    if (!list.blocks.length && list.kind !== 'legacy') fail(`${list.path}: no rules`);
    const owned = list.blocks.filter((block) => block.owner);
    const named = new Set(owned.map((block) => block.owner)).size > 1;
    list.blocks = [...owned, ...list.blocks.filter((block) => !block.owner)].map(({ owner, note, rules }) => {
      if (named && owner) {
        const name = serviceNames.get(owner);
        note = note ? `${name}. ${note}` : name;
      }
      return { note, rules };
    });
  }
  checks.finish();
  return { lists, catalog, brands, protectedText, unclassified, domainCount: domainOwner.size };
}
