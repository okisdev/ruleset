import { program, replace } from '@okisdev/foundation/node';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { download, downloadTo } from '../download.ts';
import type { Institution } from '../formats.ts';
import { languageOf, type Columns, namesOf } from '../spelling.ts';
import { data } from '../paths.ts';
import { noticeOf } from '../subjects/bics.ts';
import type { Institutions } from '../subjects/subject.ts';

interface OtherName {
  name: string;
  type?: string;
}
type Name = Required<Pick<Columns, 'name'>> & Pick<Columns, 'local'>;

const root = join(data, 'generated/bics');
const page = 'https://www.gleif.org/en/lei-data/lei-mapping/download-bic-to-lei-relationship-files';
const records = 'https://api.gleif.org/api/v1/lei-records?page%5Bsize%5D=200&filter%5Blei%5D=';
const batch = 200;
/** The API answers 60 requests a minute. */
const pause = 1050;
const largestChange = 0.2;
/** Codes that a complete table holds. */
const known = ['HSBCHKHH', 'BKCHCNBJ', 'DEUTDEFF', 'CHASUS33', 'BOTKJPJT'];

/** The newest file that the page offers, with the month it is of. */
export function newestFile(html: string) {
  const files = [
    ...html.matchAll(/href="(https:\/\/mapping\.gleif\.org\/[^"]+)"[^>]*>\s*LEI-BIC-(\d{4})(\d{2})(\d{2})\.zip/g),
  ]
    .map(([, url, year, month, day]) => ({ url, date: `${year}-${month}-${day}` }))
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!files.length) throw new Error(`${page}: no file found`);
  return files[0];
}

const foreign = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;
const tidy = (name: string) => name.replace(/\s+/g, ' ').trim();
/** Where to look for a name in Latin letters, from what the entity chose itself to what a machine made of it. */
const latin = [
  'ALTERNATIVE_LANGUAGE_LEGAL_NAME',
  'PREFERRED_ASCII_TRANSLITERATED_LEGAL_NAME',
  'TRADING_OR_OPERATING_NAME',
  'AUTO_ASCII_TRANSLITERATED_LEGAL_NAME',
];

/** The legal name, and one in Latin letters when the legal one is in another script. */
export function legalNames({
  legalName,
  otherNames = [],
  transliteratedOtherNames = [],
}: {
  legalName: OtherName;
  otherNames?: OtherName[];
  transliteratedOtherNames?: OtherName[];
}): Name {
  const legal = tidy(legalName.name);
  if (!foreign.test(legal)) return { name: legal };
  const others = [...otherNames, ...transliteratedOtherNames].filter(({ name }) => !foreign.test(name));
  const other = latin.map((kind) => others.find(({ type }) => type === kind)).find(Boolean);
  return other ? { name: tidy(other.name), local: legal } : { name: legal };
}

/** One entry for each institution code of eight characters. Branches share the first eight, so theirs are left out. */
export function tableOf(rows: { lei: string; bic: string }[], entities: Map<string, Name>) {
  const uses = new Map<string, number>();
  const holders = new Map<string, Set<string>>();
  for (const { lei, bic } of rows) {
    uses.set(lei, (uses.get(lei) ?? 0) + 1);
    const code = bic.slice(0, 8);
    holders.set(code, (holders.get(code) ?? new Set<string>()).add(lei));
  }
  const territories: Institutions = new Map();
  for (const code of [...holders.keys()].sort()) {
    const candidates = [...holders.get(code)!]
      .filter((lei) => entities.has(lei))
      .map((lei) => ({ lei, ...entities.get(lei)! }))
      .sort(
        (a, b) => uses.get(b.lei)! - uses.get(a.lei)! || a.name.length - b.name.length || a.lei.localeCompare(b.lei),
      );
    if (!candidates.length) continue;
    const { lei, name, local } = candidates[0];
    const region = code.slice(4, 6).toLowerCase();
    if (!territories.has(region)) territories.set(region, new Map());
    /* A Greek name with more Latin letters than Greek ones is still the one of the place. */
    const own = local && languageOf(local, region) === 'en' ? { local } : {};
    territories.get(region)!.set(code, {
      names: { ...namesOf({ name, ...own }, region), ...(own.local ? {} : namesOf({ name: local }, region)) },
      lei,
    });
  }
  return territories;
}

export const fileOf = (entries: Iterable<[string, Institution]>) =>
  `{\n${[...entries].map(([code, entry]) => `  "${code}": ${JSON.stringify(entry)}`).join(',\n')}\n}\n`;

async function unzip(url: string) {
  const directory = mkdtempSync(join(tmpdir(), 'bics-'));
  try {
    await downloadTo(url, join(directory, 'table.zip'));
    return (await program('unzip', ['-p', join(directory, 'table.zip')], { within: 60_000, limit: 1 << 28 })).text();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** The names of every entity in the table. */
async function readEntities(leis: string[]) {
  const entities = new Map<string, Name>();
  for (let index = 0; index < leis.length; index += batch) {
    const started = Date.now();
    const { data } = JSON.parse(String(await download(records + leis.slice(index, index + batch).join(','))));
    for (const { id, attributes } of data) entities.set(id, legalNames(attributes.entity));
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, pause - (Date.now() - started))));
  }
  return entities;
}

if (import.meta.main) {
  const { url, date } = newestFile(String(await download(page)));
  const rows = (await unzip(url))
    .split(/\r?\n/)
    .slice(1)
    .filter(Boolean)
    .map((line) => {
      const [lei, bic] = line.split(',');
      if (!/^[A-Z0-9]{20}$/.test(lei) || !/^[A-Z0-9]{4}[A-Z]{2}[A-Z0-9]{5}$/.test(bic))
        throw new Error(`${url}: ${line} is not a pair of codes`);
      return { lei, bic };
    });
  const territories = tableOf(rows, await readEntities([...new Set(rows.map(({ lei }) => lei))]));

  const total = [...territories.values()].reduce((sum, { size }) => sum + size, 0);
  const files = existsSync(root) ? readdirSync(root) : [];
  const before = files.reduce(
    (sum, file) => sum + Object.keys(JSON.parse(readFileSync(join(root, file), 'utf8'))).length,
    0,
  );
  const missing = known.filter((code) => !territories.get(code.slice(4, 6).toLowerCase())?.has(code));
  if (missing.length) throw new Error(`${date}: ${missing.join(', ')} is missing`);
  if (before && Math.abs(total - before) > before * largestChange && !process.argv.includes('--accept'))
    throw new Error(`${date}: went from ${before} to ${total} codes`);

  mkdirSync(root, { recursive: true });
  for (const file of files) if (!territories.has(file.slice(0, 2))) rmSync(join(root, file));
  for (const [region, entries] of territories) await replace(join(root, `${region}.json`), fileOf(entries));
  await replace(join(data, 'generated/bics.json'), `${JSON.stringify({ date, notice: noticeOf(date) }, null, 2)}\n`);
  console.log(`${date}: ${total} codes in ${territories.size} territories, ${before} before.`);
}
