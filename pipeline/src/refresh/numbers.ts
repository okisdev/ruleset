import { program, replace } from '@okisdev/foundation/node';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Converter } from 'opencc-js/cn2t';
import { download, downloadTo } from '../download.ts';
import { type Columns, namesOf } from '../spelling.ts';
import type { RawNumbers } from '../numbers/load.ts';
import { data } from '../paths.ts';

const root = join(data, 'generated/numbers');
const version = join(data, 'generated/numbers.json');
const newest = 'https://api.github.com/repos/google/libphonenumber/releases/latest';
const archive = (release: string) => `https://codeload.github.com/google/libphonenumber/tar.gz/refs/tags/${release}`;
const largestChange = 0.2;

/** `86130|China Unicom` on each line, among comments. A line without a name takes back that of a shorter start. */
export type Prefixes = Map<string, string>;
export function readPrefixes(text: string): Prefixes {
  const found: Prefixes = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    const [digits, name] = line.split('|');
    if (!/^\d+$/.test(digits) || name === undefined) throw new Error(`Not a prefix: ${line}`);
    found.set(digits, name.trim());
  }
  return found;
}

/** The name of the longest start of the digits. */
export function longest(prefixes: Prefixes, digits: string) {
  for (let length = digits.length; length > 0; length--) {
    const name = prefixes.get(digits.slice(0, length));
    if (name !== undefined) return name;
  }
  return '';
}

const convert = Converter({ from: 'cn', to: 'hk' });
type Written = Partial<Record<keyof Columns, Prefixes>>;

/** Joins the places and the carriers of one calling code, without the starts that say the same as a shorter one. */
export function numbersOf(places: Written, carriers: Written): RawNumbers {
  const lists = [places, carriers].map((written) => {
    const entries: RawNumbers['places'] = [];
    const known = new Map<string, number>();
    const at = (digits: string): number | null => {
      const name = written.name ? longest(written.name, digits) : '';
      if (!name) return null;
      const zh = written.zh && longest(written.zh, digits);
      const zhHant = (written.zhHant && longest(written.zhHant, digits)) || (zh && convert(zh));
      const entry = { names: namesOf({ name, ...(zh && zhHant ? { zh, zhHant } : {}) }) };
      const key = JSON.stringify(entry);
      if (!known.has(key)) known.set(key, entries.push(entry) - 1);
      return known.get(key)!;
    };
    return { entries, at };
  });
  const starts = [places, carriers].flatMap(({ name }) => [...(name?.keys() ?? [])]);
  const prefixes: RawNumbers['prefixes'] = {};
  for (const digits of [...new Set(starts)].sort()) {
    const found = lists.map(({ at }) => at(digits)) as [number | null, number | null];
    let shorter = digits.slice(0, -1);
    while (shorter && !(` ${shorter}` in prefixes)) shorter = shorter.slice(0, -1);
    const [place, carrier] = shorter ? prefixes[` ${shorter}`] : [null, null];
    if (found[0] !== place || found[1] !== carrier) prefixes[` ${digits}`] = found;
  }
  return {
    places: lists[0].entries,
    carriers: lists[1].entries,
    prefixes: Object.fromEntries(Object.entries(prefixes).map(([digits, found]) => [digits.trim(), found])),
  };
}

/** One entry on each line, in the order of the digits. */
export function fileText({ places, carriers, prefixes }: RawNumbers) {
  const lines = (entries: unknown[]) =>
    entries.length ? `[\n${entries.map((entry) => `    ${JSON.stringify(entry)}`).join(',\n')}\n  ]` : '[]';
  const starts = Object.entries(prefixes)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([digits, found]) => `    "${digits}": ${JSON.stringify(found)}`);
  return `{\n  "places": ${lines(places)},\n  "carriers": ${lines(carriers)},\n  "prefixes": {\n${starts.join(',\n')}\n  }\n}\n`;
}

if (import.meta.main) {
  const accept = process.argv.includes('--accept');
  const { tag_name: release }: { tag_name: string } = JSON.parse(String(await download(newest)));
  const folder = mkdtempSync(join(tmpdir(), 'numbers-'));
  try {
    await downloadTo(archive(release), join(folder, 'source.tar.gz'));
    await program('tar', ['-xzf', 'source.tar.gz', '--strip-components=1'], {
      directory: folder,
      within: 120_000,
      limit: 64 * 1024,
    });
    const read = (kind: string, language: string, code: string) => {
      const file = join(folder, 'resources', kind, language, `${code}.txt`);
      return existsSync(file) ? readPrefixes(readFileSync(file, 'utf8')) : undefined;
    };
    const written = (kind: string, code: string): Written => ({
      name: read(kind, 'en', code),
      zh: read(kind, 'zh', code),
      zhHant: read(kind, 'zh_Hant', code),
    });
    const codes = new Set(
      ['geocoding', 'carrier'].flatMap((kind) =>
        readdirSync(join(folder, 'resources', kind, 'en')).map((file) => file.slice(0, -'.txt'.length)),
      ),
    );
    const files = new Map(
      [...codes].map((code) => [code, numbersOf(written('geocoding', code), written('carrier', code))]),
    );
    const total = [...files.values()].reduce((sum, { prefixes }) => sum + Object.keys(prefixes).length, 0);
    const before = existsSync(version) ? JSON.parse(readFileSync(version, 'utf8')).total : undefined;
    if (!accept && before && Math.abs(total - before) > before * largestChange)
      throw new Error(`${before} starts became ${total}. Pass --accept once that is confirmed.`);
    rmSync(root, { recursive: true, force: true });
    mkdirSync(root, { recursive: true });
    for (const [code, numbers] of files) await replace(join(root, `${code}.json`), fileText(numbers));
    await replace(version, `${JSON.stringify({ release, total }, null, 2)}\n`);
    console.log(`${release}: ${files.size} calling codes, ${total} starts`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
