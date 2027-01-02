import { isDate, isId, isList, isTravelUrl, isText, nameError, validation } from '../directory/validation.ts';
import type { Names } from '../formats.ts';
import { terminal } from './flights.ts';

const kinds = [
  'lounge',
  'transit-hotel',
  'rest-pod',
  'shower',
  'left-luggage',
  'atm',
  'foreign-exchange',
  'wifi',
  'car-hire',
] as const;
const sides = ['airside', 'landside', 'both'] as const;

export interface Facility extends Names {
  id: string;
  airport: string;
  terminal?: string;
  kind: (typeof kinds)[number];
  side: (typeof sides)[number];
  level?: string;
  nearGate?: string;
  /** A source that states the conditions of entry. Required for lounges. */
  eligibility?: string;
  hours?: string;
  sources: string[];
  checked: string;
}

const fields = [
  'id',
  'name',
  'zh',
  'zhHant',
  'airport',
  'terminal',
  'kind',
  'side',
  'level',
  'nearGate',
  'eligibility',
  'hours',
  'sources',
  'checked',
];

export function checkFacilities(rows: Facility[], airports: Set<string>): void {
  if (!Array.isArray(rows) || !rows.length) throw new Error('travel/facilities: expected a nonempty array');
  const { keys, fail, finish } = validation();
  const ids = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const where = 'travel/facilities ' + (index + 1);
    if (!keys(row, fields, where)) continue;
    const { id, airport, kind, side, eligibility, sources, checked } = row;
    if (!isId(id)) fail(`${where}: invalid facility ID`);
    if (ids.has(id)) fail(`${where}: duplicate facility ID ${id}`);
    ids.add(id);
    const error = nameError(row);
    if (error) fail(`${where}: ${error}`);
    if (!airports.has(airport)) fail(`${where}: unknown airport ${airport}`);
    if (row.terminal !== undefined && (!isText(row.terminal) || !terminal.test(row.terminal)))
      fail(`${where}: invalid terminal`);
    for (const field of ['level', 'nearGate'] as const)
      if (row[field] !== undefined && !isText(row[field])) fail(`${where}: invalid ${field}`);
    if (!kinds.includes(kind)) fail(`${where}: invalid kind`);
    if (!sides.includes(side)) fail(`${where}: invalid side`);
    if (!isList(sources, isTravelUrl)) fail(`${where}: needs distinct public HTTPS sources`);
    else if ((kind === 'lounge' || eligibility !== undefined) && (!eligibility || !sources.includes(eligibility)))
      fail(`${where}: eligibility must link to one of the sources`);
    else if (row.hours !== undefined && !sources.includes(row.hours))
      fail(`${where}: hours must link to one of the sources`);
    if (!isDate(checked)) fail(`${where}: invalid checked date`);
  }
  finish();
}
