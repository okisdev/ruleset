import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const plans = {
  cn: { code: '86', number: /^(1\d{4}|9\d{4,7}|10\d{6}|[48]00\d{7}|0[1-9]\d{8,10})$/, dialledLocally: true },
  hk: { code: '852', number: /^[2-9]\d{7}$/, dialledLocally: false },
};
const uses = ['support', 'outbound', 'card-loss'];

function isOfficialSource(value) {
  return typeof value === 'string' && URL.canParse(value) && new URL(value).protocol === 'https:';
}

function isDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
}

/** The spellings a phone may show for an incoming call. Mainland numbers arrive with and without the country code. */
export function callerNumbers({ region, number }) {
  const { code, dialledLocally } = plans[region];
  const international = `+${code}${number.replace(/^0/, '')}`;
  return dialledLocally ? [number, international] : [international];
}

export function loadPhones(directory, { fail, keys }) {
  const phones = new Map();
  const claimed = new Map();
  for (const file of readdirSync(directory).sort()) {
    const region = file.slice(0, -'.json'.length);
    if (!file.endsWith('.json') || !Object.hasOwn(plans, region)) {
      fail(`source/phones/${file}: must be named after a region with a numbering plan`);
      continue;
    }
    for (const [id, entries] of Object.entries(JSON.parse(readFileSync(join(directory, file), 'utf8')))) {
      const where = `phones ${region} ${id}`;
      if (!Array.isArray(entries) || !entries.length) {
        fail(`${where}: must be a non empty array`);
        continue;
      }
      for (const entry of entries) {
        if (!keys(entry, ['number', 'use', 'source', 'checked'], where)) continue;
        const { number, use, source, checked } = entry;
        if (typeof number !== 'string' || !plans[region].number.test(number)) {
          fail(`${where}: ${number} is not a national number in ${region}`);
          continue;
        }
        if (!Array.isArray(use) || !use.length || new Set(use).size !== use.length || !use.every((value) => uses.includes(value))) {
          fail(`${where}: ${number} needs distinct uses from ${uses.join(', ')}`);
        }
        if (!isOfficialSource(source)) fail(`${where}: ${number} needs an https source`);
        if (!isDate(checked)) fail(`${where}: ${number} needs the date it was checked`);
        const key = `${region} ${number}`;
        if (claimed.has(key)) fail(`${where}: ${number} already belongs to ${claimed.get(key)}`);
        claimed.set(key, id);
        if (!phones.has(id)) phones.set(id, []);
        phones.get(id).push({ region, number, use, source, checked });
      }
    }
  }
  return phones;
}
