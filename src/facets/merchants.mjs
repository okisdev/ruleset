import { readFileSync } from 'node:fs';
import { isId, isText, nameError } from '../validation.mjs';

export function loadMerchants(path, { fail, keys }) {
  const merchants = new Map();
  const { types, brands, ...rest } = JSON.parse(readFileSync(path, 'utf8'));
  for (const key of Object.keys(rest)) fail(`source/merchants.json: unknown key ${key}`);
  const typeIds = new Set();
  for (const type of types) {
    if (!keys(type, ['id', 'name', 'zh', 'zhHant'], `merchant type ${type?.id}`)) continue;
    if (!isId(type.id)) fail(`merchant type ${type.id}: needs an id`);
    if (nameError(type)) fail(`merchant type ${type.id}: ${nameError(type)}`);
    if (typeIds.has(type.id)) fail(`merchant type ${type.id}: listed twice`);
    typeIds.add(type.id);
  }
  const claimed = new Map();
  for (const [id, merchant] of Object.entries(brands)) {
    const where = `merchant ${id}`;
    if (!keys(merchant, ['type', 'about', 'aliases'], where)) continue;
    const { type, about, aliases } = merchant;
    if (!typeIds.has(type)) fail(`${where}: unknown type ${type}`);
    if (about !== undefined && !isText(about)) fail(`${where}: about is one line of text`);
    if (aliases !== undefined && !(Array.isArray(aliases) && aliases.length && aliases.every(isText))) {
      fail(`${where}: aliases must be a non empty array of names`);
      continue;
    }
    for (const alias of aliases ?? []) {
      const key = alias.toLowerCase();
      if (claimed.has(key)) fail(`${where}: ${alias} already belongs to ${claimed.get(key)}`);
      claimed.set(key, id);
    }
    merchants.set(id, merchant);
  }
  return { types, merchants };
}
