import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Code } from './model.ts';

/** One permanent identifier and what the sources call it. */
export interface Identity {
  id: string;
  kind: string;
  /** The name on the signs, in the language of the network. */
  name: string;
  operators: string[];
  codes: Code[];
}
/** What a source says about one entity, before it has an identifier. */
export interface Claim {
  kind: string;
  name: string;
  operators: string[];
  codes: Code[];
}
export type Verdict =
  | { id: string; changed?: 'name' | 'operator' }
  | { review: 'moved' | 'conflict' | 'unknown'; candidates: string[] };

const header = 'id\tkind\toperators\tname\tcodes';
const writeCode = ({ scheme, value, from, to }: Code) =>
  `${scheme}:${value.replace(/[\s%@]/g, encodeURIComponent)}${from || to ? `@${from ?? ''}..${to ?? ''}` : ''}`;
function readCode(text: string): Code {
  const at = text.indexOf(':');
  const [value, span] = text.slice(at + 1).split('@');
  const [from, to] = span?.split('..') ?? [];
  return {
    scheme: text.slice(0, at),
    value: decodeURIComponent(value),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  };
}

export function readIdentities(text: string): Identity[] {
  const [first, ...rows] = text.split('\n').filter(Boolean);
  if (first !== header) throw new Error('The identity table starts with its column names');
  return rows.map((row) => {
    const [id, kind, operators, name, codes, ...more] = row.split('\t');
    if (!codes || more.length) throw new Error(`Not an identity: ${row}`);
    return {
      id,
      kind,
      operators: operators ? operators.split(' ') : [],
      name,
      codes: codes.split(' ').map(readCode),
    };
  });
}
export const writeIdentities = (rows: Identity[]) =>
  [
    header,
    ...rows
      .toSorted((a, b) => (a.kind === b.kind ? (a.id < b.id ? -1 : 1) : a.kind < b.kind ? -1 : 1))
      .map(({ id, kind, operators, name, codes }) =>
        [id, kind, operators.join(' '), name, codes.map(writeCode).join(' ')].join('\t'),
      ),
    '',
  ].join('\n');

/** Width, case and brackets differ between editions of one source. */
export const sameName = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s・.,'’\-‐–—]/g, '')
    .replace(/\(.*?\)/g, '');
const key = ({ scheme, value }: Code) => `${scheme}:${value}`;
const current = ({ to }: Code) => !to;

export class Identities {
  readonly rows: Identity[];
  private readonly byId = new Map<string, Identity>();
  private readonly byCode = new Map<string, Identity>();
  private readonly byName: Map<string, Identity[]>;
  constructor(rows: Identity[]) {
    this.rows = rows;
    for (const row of rows) {
      if (this.byId.has(row.id)) throw new Error(`${row.id} is assigned twice`);
      this.byId.set(row.id, row);
      for (const code of row.codes.filter(current)) {
        const at = `${family(row.kind)}/${key(code)}`;
        if (this.byCode.has(at)) throw new Error(`${key(code)} names ${this.byCode.get(at)!.id} and ${row.id}`);
        this.byCode.set(at, row);
      }
    }
    this.byName = Map.groupBy(rows, (row) => `${family(row.kind)}/${sameName(row.name)}`);
  }
  get = (id: string) => this.byId.get(id);
  has = (id: string) => this.byId.has(id);

  /**
   * A code alone proves nothing, because sources hand one to another station. The name or the operator has to agree as
   * well, and no other entity may fit better.
   */
  resolve(claim: Claim): Verdict {
    const found = new Set(
      claim.codes.filter(current).flatMap((code) => this.byCode.get(`${family(claim.kind)}/${key(code)}`) ?? []),
    );
    const agrees = (row: Identity) => sameName(row.name) === sameName(claim.name);
    const runs = (row: Identity) =>
      !claim.operators.length || !row.operators.length || row.operators.some((id) => claim.operators.includes(id));
    const exact = (this.byName.get(`${family(claim.kind)}/${sameName(claim.name)}`) ?? []).filter(
      (row) => runs(row) && !found.has(row),
    );
    if (found.size > 1) return { review: 'conflict', candidates: [...found].map(({ id }) => id) };
    const [row] = found;
    if (!row) {
      if (exact.length) return { review: 'moved', candidates: exact.map(({ id }) => id) };
      return { review: 'unknown', candidates: [] };
    }
    if (agrees(row) && runs(row)) return { id: row.id };
    if (agrees(row) && !exact.length) return { id: row.id, changed: 'operator' };
    if (runs(row) && !agrees(row) && !exact.length) return { id: row.id, changed: 'name' };
    return { review: 'conflict', candidates: [row.id, ...exact.map(({ id }) => id)] };
  }
}

/** Two claims for one identifier cannot both hold, so the one that changed nothing keeps it. */
export function resolveAll(identities: Identities, claims: Claim[]): Verdict[] {
  const verdicts = claims.map((claim) => identities.resolve(claim));
  const rivals = Map.groupBy(verdicts.keys(), (at) => {
    const verdict = verdicts[at];
    return 'id' in verdict ? verdict.id : undefined;
  });
  for (const [id, places] of rivals) {
    if (!id || places.length < 2) continue;
    const exact = places.filter((at) => !('changed' in verdicts[at]));
    for (const at of places)
      if (exact.length !== 1 || at !== exact[0]) verdicts[at] = { review: 'conflict', candidates: [id] };
  }
  return verdicts;
}

const family = (kind: string) => (kind === 'line' ? 'line' : 'place');

/** A readable identifier that nothing else has. It is made once and never derived again. */
export function assign(region: string, words: string, taken: { has: (id: string) => boolean }) {
  const slug = words
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) throw new Error(`No letters to name ${words}`);
  const base = slug.startsWith(`${region}-`) ? slug : `${region}-${slug}`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

export const identityFile = (folder: string) => join(folder, 'identity.tsv');
export const loadIdentities = (folder: string) => {
  const file = identityFile(folder);
  return new Identities(existsSync(file) ? readIdentities(readFileSync(file, 'utf8')) : []);
};
export const saveIdentities = (folder: string, rows: Identity[]) =>
  writeFileSync(identityFile(folder), writeIdentities(rows));
