import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRegion } from '../directory/territories.ts';
import { type Checks, isDate, isList, isOfficialSource, isText } from '../directory/validation.ts';
import type { Brand, CodeHistory, CodePeriod, Subjects } from '../formats.ts';

const codes = {
  airports: { iata: /^[A-Z]{3}$/, icao: /^[A-Z][A-Z0-9]{3}$/ },
  airlines: { iata: /^(?=.*[A-Z])[A-Z0-9]{2}$/, icao: /^[A-Z]{3}$/ },
};
const kinds = ['iata', 'icao'] as const;

export function assignments(
  subjects: Pick<Subjects, 'airports' | 'airlines'>,
  history: CodeHistory,
  subject: keyof CodeHistory,
  checks: Checks,
  retired: ReadonlySet<string> = new Set(),
) {
  const holders = new Map<string, Set<string>>();
  const known = new Set<string>();
  const periods = new Map<string, CodePeriod[]>();
  const claim = (key: string, id: string) => {
    if (!holders.has(key)) holders.set(key, new Set());
    holders.get(key)!.add(id);
  };
  for (const row of subjects[subject]) {
    const id = row.region + ' ' + row.id;
    known.add(id);
    for (const kind of kinds) {
      const value = row[kind];
      if (value) for (const code of Array.isArray(value) ? value : [value]) claim(kind + ' ' + code, id);
    }
  }
  const rows = history[subject];
  if (!Array.isArray(rows)) checks.fail(`code-history.json: missing ${subject}`);
  else
    for (const [i, row] of rows.entries()) {
      const where = `code-history.json ${subject} ${i + 1}`;
      if (!checks.keys(row, ['kind', 'code', 'id', 'name', 'region', 'start', 'end', 'sources', 'checked'], where))
        continue;
      const { kind, code, start, end, id, name, region, checked, sources } = row;
      if (!kinds.includes(kind) || typeof code !== 'string' || !codes[subject][kind].test(code))
        checks.fail(`${where}: invalid code`);
      if (
        !isRegion(region) ||
        (id === null ? !isText(name) : !known.has(region + ' ' + id) && !(end && retired.has(id)))
      )
        checks.fail(`${where}: unknown holder`);
      if (
        (!start && !end) ||
        (start !== undefined && !isDate(start)) ||
        (end !== undefined && !isDate(end)) ||
        (start && end && start > end)
      )
        checks.fail(`${where}: invalid period`);
      if (!isDate(checked) || !isList(sources, isOfficialSource)) checks.fail(`${where}: missing evidence`);
      const key = kind + ' ' + code,
        holder = region + ' ' + (id ?? name);
      if (id !== null && !end && !holders.get(key)?.has(holder))
        checks.fail(`${where}: open assignment must match a current holder`);
      const others = periods.get(key) ?? [];
      for (const prior of others) {
        const overlap = (!prior.end || !start || prior.end >= start) && (!end || !prior.start || end >= prior.start);
        const handover = (prior.end === start && start !== undefined) || (prior.start === end && end !== undefined);
        if (
          overlap &&
          ((prior.id === id && prior.region === region && prior.name === name) ||
            (!handover && (subject === 'airports' || kind === 'icao')))
        )
          checks.fail(`${where}: overlapping assignments for ${code}`);
      }
      others.push(row);
      periods.set(key, others);
      claim(key, holder);
    }
  const codeConflicts = [...holders]
    .filter(([, set]) => set.size > 1)
    .map(([key]) => {
      const [kind, code] = key.split(' ');
      return { kind, code };
    });
  return { codeHistory: rows, codeConflicts };
}

export function loadCodeHistory(directory: string, subjects: Subjects, checks: Checks, brands: Brand[]) {
  const history: CodeHistory = JSON.parse(readFileSync(join(directory, 'code-history.json'), 'utf8'));
  checks.keys(history, ['airlines', 'airports'], 'code-history.json');
  return {
    airlines: assignments(
      subjects,
      history,
      'airlines',
      checks,
      new Set(
        brands.filter((b) => b.type === 'airline' && !subjects.airlines.some((a) => a.id === b.id)).map((b) => b.id),
      ),
    ),
    airports: assignments(subjects, history, 'airports', checks),
  };
}

export function permits(
  rows: CodePeriod[],
  code: string,
  id: string,
  region: string | undefined,
  start: string,
  end: string,
) {
  const dates = rows.filter((row) => row.kind === 'iata' && row.code === code);
  if (!dates.length) return true;
  const possible = dates.filter((row) => (!row.start || row.start <= end) && (!row.end || row.end >= start));
  if (possible.length !== 1) return false;
  const owner = possible[0];
  return (
    owner.id === id &&
    (!region || owner.region === region) &&
    (!owner.start || owner.start <= start) &&
    (!owner.end || owner.end >= end)
  );
}
