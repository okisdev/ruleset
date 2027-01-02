import { program, replace } from '@okisdev/foundation/node';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from '@okisdev/foundation';
import type { Airline, Airport, FlightFeed, Leg, Subjects, USFlight } from '../formats.ts';
import { readTable } from '../csv.ts';

const table = 'https://www.transtats.bts.gov/DL_SelectFields.aspx?gnoyr_VQ=FJE&QO_fu146_anzr=Nv4%20Pn44vr45';
const fields = [
  'YEAR',
  'MONTH',
  'CLASS',
  'DEPARTURES_SCHEDULED',
  'DEPARTURES_PERFORMED',
  'SEATS',
  'PASSENGERS',
  'AIRLINE_ID',
  'CARRIER',
  'ORIGIN',
  'DEST',
  'AIRCRAFT_TYPE',
] as const;

export function requestFor(html: string) {
  const latest = html.match(/Latest Available Data:\s*([A-Za-z]+) (\d{4})/);
  if (!latest || !/T-100 International Segment\s+\(All Carriers\)/.test(html))
    throw new Error('Missing BTS international segment release');
  const [, name, year] = latest;
  const month = [...html.matchAll(/<option value="(\d+)">([A-Za-z]+)<\/option>/g)].find(
    ([, , label]) => label === name,
  )?.[1];
  if (!month || !/^(?:[1-9]|1[0-2])$/.test(month)) throw new Error(`Unknown BTS month: ${name}`);
  const start = `${year}-${month.padStart(2, '0')}-01`;
  const end = new Date(Date.UTC(Number(year), Number(month), 0)).toISOString().slice(0, 10);
  if (end >= new Date().toISOString().slice(0, 10)) throw new Error(`Incomplete BTS month: ${start}`);
  const body = new URLSearchParams({ cboGeography: 'All', cboYear: year, cboPeriod: month, btnDownload: 'Download' });
  for (const [, key, value] of html.matchAll(/<input type="hidden" name="(__\w+)"[^>]* value="([^"]*)"/g))
    body.set(key, value);
  if (!body.has('__VIEWSTATE') || !body.has('__EVENTVALIDATION')) throw new Error('Missing BTS download form');
  for (const field of fields) body.set(field, 'on');
  return { start, end, body };
}

type Carrier = Pick<Airline, 'id' | 'region' | 'dot' | 'cargo'>;

interface Bucket extends Leg {
  count: number;
  scheduled: number;
  seats: number;
  passengers: number;
  seatedDepartures: number;
  aircraft: Map<string, number>;
}

function nonNegativeInteger(value: string, label: string) {
  const count = Number(value);
  if (!/^\d+(?:\.0+)?$/.test(value) || !Number.isSafeInteger(count)) throw new Error(`Invalid BTS ${label}`);
  return count;
}

function aircraftTypeOf(value: string) {
  if (!/^\d{1,3}(?:\.0+)?$/.test(value)) throw new Error('Invalid BTS aircraft type');
  const code = Number(value);
  return code ? String(code).padStart(3, '0') : undefined;
}

const round = (value: number, decimals: number) => Number(value.toFixed(decimals));

function finalize(bucket: Bucket): USFlight {
  const { id, region, from, to, count, scheduled, seats, passengers, seatedDepartures, aircraft } = bucket;
  const flight: USFlight = { id, region, from, to, count };
  if (scheduled > 0) flight.departuresScheduled = scheduled;
  if (seats > 0 || passengers > 0) flight.passengers = passengers;
  if (seats > 0) flight.seats = seats;
  if (seats > 0 && seatedDepartures === count && passengers <= seats) flight.loadFactor = round(passengers / seats, 4);
  if (seatedDepartures === count) {
    flight.averageSeats = round(seats / count, 1);
    flight.averagePassengers = round(passengers / count, 1);
  }
  if (aircraft.size)
    flight.aircraftMix = Object.fromEntries([...aircraft.entries()].sort(([a], [b]) => a.localeCompare(b)));
  return flight;
}

function parseRows(csv: string) {
  const text = csv.replace(/^\uFEFF/, '').trim();
  const rows = readTable(text);
  if (!rows.length || fields.some((field) => !(field in rows[0])) || rows.length !== text.split('\n').length - 1)
    throw new Error('Invalid BTS segment table');
  return rows;
}

function flightsFromRows(
  rows: Record<string, string>[],
  start: string,
  airlines: Carrier[],
  airports: Pick<Airport, 'iata'>[],
): USFlight[] {
  const scheduled = rows.filter((row) => {
    if (`${row.YEAR}-${row.MONTH.padStart(2, '0')}-01` !== start) throw new Error(`Expected BTS data for ${start}`);
    return row.CLASS === 'F';
  });
  const passenger = Map.groupBy(
    airlines.filter((a) => !a.cargo).flatMap((a) => (a.dot ?? []).map((dot) => ({ dot, a }))),
    (r) => r.dot,
  );
  const listed = Map.groupBy(airports, ({ iata }) => iata);
  const buckets = new Map<string, Bucket>();
  for (const [certificate, segments] of Map.groupBy(scheduled, (row) => row.AIRLINE_ID)) {
    const matches = passenger.get(certificate);
    if (matches?.length !== 1) continue;
    const { id, region } = matches[0].a;
    for (const row of segments) {
      const from = row.ORIGIN;
      const to = row.DEST;
      const performed = nonNegativeInteger(row.DEPARTURES_PERFORMED, 'departures performed');
      const planned = nonNegativeInteger(row.DEPARTURES_SCHEDULED, 'departures scheduled');
      const seats = nonNegativeInteger(row.SEATS, 'seats');
      const passengers = nonNegativeInteger(row.PASSENGERS, 'passengers');
      const aircraftType = aircraftTypeOf(row.AIRCRAFT_TYPE);
      if ((!performed && !planned) || from === to || listed.get(from)?.length !== 1 || listed.get(to)?.length !== 1)
        continue;
      const key = `${id}/${region}/${from}/${to}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          id,
          region,
          from,
          to,
          count: 0,
          scheduled: 0,
          seats: 0,
          passengers: 0,
          seatedDepartures: 0,
          aircraft: new Map(),
        };
        buckets.set(key, bucket);
      }
      bucket.count += performed;
      bucket.scheduled += planned;
      if (performed > 0) {
        bucket.seats += seats;
        bucket.passengers += passengers;
        if (seats > 0) bucket.seatedDepartures += performed;
        if (aircraftType) bucket.aircraft.set(aircraftType, (bucket.aircraft.get(aircraftType) ?? 0) + performed);
      }
    }
  }
  return [...buckets.keys()]
    .filter((key) => buckets.get(key)!.count > 0)
    .sort()
    .map((key) => finalize(buckets.get(key)!));
}

export function flightsOf(
  csv: string,
  start: string,
  airlines: Carrier[],
  airports: Pick<Airport, 'iata'>[],
): USFlight[] {
  return flightsFromRows(parseRows(csv), start, airlines, airports);
}

export function feedOf(
  csv: string,
  airlines: Carrier[],
  airports: Pick<Airport, 'iata'>[],
  expectedStart?: string,
): Extract<FlightFeed, { source: 'us' }> {
  const rows = parseRows(csv);
  const { YEAR: year, MONTH: month } = rows[0];
  if (!/^\d{4}$/.test(year) || !/^(?:0?[1-9]|1[0-2])$/.test(month)) throw new Error('Invalid BTS period');
  const start = expectedStart ?? `${year}-${month.padStart(2, '0')}-01`;
  const end = new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return { source: 'us', start, end, flights: flightsFromRows(rows, start, airlines, airports) };
}

export async function refreshUS({ airlines, airports }: Pick<Subjects, 'airlines' | 'airports'>): Promise<FlightFeed> {
  const headers = { 'user-agent': 'Mozilla/5.0' };
  const signal = AbortSignal.timeout(60_000);
  const page = await request(table, { headers, signal, within: 60_000, limit: 4 * 1024 * 1024 });
  const { body, start, end } = requestFor(page.text());
  const cookie = page.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  const response = await request(table, {
    within: 60_000,
    limit: 16 * 1024 * 1024,
    redirects: 'refuse',
    method: 'POST',
    body,
    headers: { ...headers, cookie, referer: table },
    signal,
  });
  if (!response.headers.get('content-type')?.includes('application/zip'))
    throw new Error(`BTS download failed: HTTP ${response.status} ${response.headers.get('content-type')}`);
  const archive = response.body;
  const scratch = mkdtempSync(join(tmpdir(), 'atlas-bts-'));
  try {
    await replace(join(scratch, 'segments.zip'), archive);
    const csv = (
      await program('unzip', ['-p', 'segments.zip', 'T_T100I_SEGMENT_ALL_CARRIER.csv'], {
        directory: scratch,
        limit: 1 << 25,
        within: 30_000,
      })
    ).text();
    const feed = feedOf(csv, airlines, airports, start);
    if (feed.end !== end) throw new Error(`Expected BTS period ending ${end}`);
    if (feed.flights.length < 1000) throw new Error(`${start}: only ${feed.flights.length} BTS segments`);
    return feed;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
