import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Row, readTable } from '../csv.ts';
import { download } from '../download.ts';
import { loadSource } from '../load.ts';
import { data } from '../paths.ts';
import type { Airport } from '../formats.ts';

const listing = 'https://davidmegginson.github.io/ourairports-data/airports.csv';
/** Degrees of latitude and longitude, about five kilometers. */
const near = 0.05;

/** What the listing says about the airports of the directory, and the ones it has that the directory does not. */
export function compare(
  airports: Pick<Airport, 'id' | 'iata' | 'icao' | 'status' | 'region' | 'names' | 'position'>[],
  rows: Row[],
) {
  const byIata = new Map(rows.filter((row) => row.iata_code).map((row) => [row.iata_code, row]));
  const byIcao = new Map(rows.filter((row) => row.icao_code).map((row) => [row.icao_code, row]));
  const listed = new Set(airports.flatMap(({ iata, icao }) => [iata, icao]));
  const gone = [];
  const moved = [];
  for (const { id, iata, icao, status, region, names, position } of airports) {
    if (status) continue;
    const name = names.en;
    const row = byIata.get(iata ?? '') ?? byIcao.get(icao ?? '');
    if (row?.scheduled_service !== 'yes' || row.type === 'closed')
      gone.push({
        id,
        iata,
        region,
        name,
        now: row ? `${row.name}, ${row.type === 'closed' ? 'closed' : 'no scheduled flights'}` : null,
      });
    if (!row) continue;
    const change: { icao?: [string | null, string]; region?: [string, string]; position?: [number[], number[]] } = {};
    if ((row.icao_code || undefined) !== icao && /^[A-Z][A-Z0-9]{3}$/.test(row.icao_code))
      change.icao = [icao ?? null, row.icao_code];
    if (row.iso_country.toLowerCase() !== region) change.region = [region, row.iso_country.toLowerCase()];
    const place = [Number(row.longitude_deg), Number(row.latitude_deg)];
    if (place.some((value, index) => Math.abs(value - position[index]) > near)) change.position = [position, place];
    if (Object.keys(change).length) moved.push({ id, iata, region, name, ...change });
  }
  const missing = rows
    .filter(
      (row) =>
        row.iata_code &&
        row.scheduled_service === 'yes' &&
        row.type !== 'closed' &&
        !listed.has(row.iata_code) &&
        !listed.has(row.icao_code),
    )
    .map((row) => ({
      iata: row.iata_code,
      icao: row.icao_code || null,
      region: row.iso_country.toLowerCase(),
      name: row.name,
    }));
  return { gone, moved, missing };
}

if (import.meta.main) {
  const rows = readTable(String(await download(listing)));
  if (rows.length < 50_000) throw new Error(`${listing}: only ${rows.length} airports`);
  const unlisted = JSON.parse(readFileSync(join(data, 'review/unlisted.json'), 'utf8'));
  const { missing, ...rest } = compare(loadSource(data).subjects.airports, rows);
  console.log(
    JSON.stringify(
      { ...rest, missing: missing.filter(({ iata }) => !Object.hasOwn(unlisted.airports, iata)) },
      null,
      2,
    ),
  );
}
