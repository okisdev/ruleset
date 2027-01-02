import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { program, replace } from '@okisdev/foundation/node';
import { digest } from '../archives.ts';
import { readTable } from '../csv.ts';
import { isDate } from '../directory/validation.ts';
import { loadSource } from '../load.ts';
import { data } from '../paths.ts';
import { adapters } from '../transport/adapters/index.ts';
import type { Point } from '../transport/model.ts';
import { readManifest, readPacked, readRelease, writePacked } from '../transport/store.ts';

type Call = [code: string, arrival: number, departure: number];
/** One release of the timetable. Times are minutes from midnight of the day a train leaves its first station. */
export interface Edition {
  version: string;
  tag: string;
  digest: string;
  coordinatesDigest: string;
  start: string;
  end: string;
  stops: { code: string; name: string; pinyin?: string; position?: Point }[];
  days: Record<string, string[]>;
  trips: { id: string; numbers: string[]; service: string; stops: Call[] }[];
  rejected: string[];
}
interface Release {
  tag_name: string;
  assets: { name: string; digest: string; size: number }[];
}

const id = 'cn-rail';
const repository = 'wensimehrp/chinese-railway-gtfs';
const archive = 'output_gtfs.zip';
const positions = 'coordinates.csv';
const tables = ['agency', 'feed_info', 'stops', 'translations', 'trips', 'calendar_dates', 'stop_times'];
const mebibyte = 1024 * 1024;
const day = 24 * 60;
/** No train stands at a station for longer over midnight. */
const longestStop = 120;

function dayOf(value: string) {
  const day = value.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
  if (!isDate(day)) throw new Error(`Not a day of the railway timetable: ${value}`);
  return day;
}
function versionOf(tag: string) {
  if (!/^gtfs-\d{8}-\d{6}$/.test(tag)) throw new Error(`Not a release of the railway timetable: ${tag}`);
  return dayOf(tag.slice(5, 13));
}
function minutes(time: string) {
  const match = /^(\d{1,2}):([0-5]\d):00$/.exec(time);
  if (!match) throw new Error(`Not a time of the railway timetable: ${time}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** The feed dates a call by its departure, so an arrival before midnight of a stop that goes past it is a day late. */
const overMidnight = (calls: Call[]): Call[] =>
  calls.map(([code, arrives, departs], i) => {
    const before = arrives - day;
    const stands =
      i > 0 &&
      i < calls.length - 1 &&
      arrives > departs &&
      Math.floor(arrives / day) === Math.floor(departs / day) &&
      departs - before <= longestStop &&
      before >= calls[i - 1][2];
    return [code, stands ? before : arrives, departs];
  });

export function editionOf(tag: string, files: Record<string, string>, coordinates: Buffer, hash: string): Edition {
  function table(key: string) {
    const text = files[key].replace(/^\uFEFF/, '').trimEnd();
    const rows = readTable(text);
    if (!rows.length || rows.length !== text.split('\n').length - 1) throw new Error(`Invalid rail table: ${key}`);
    return rows;
  }
  const [info] = table('feed_info');
  const version = dayOf(info.feed_version);
  const start = dayOf(info.feed_start_date);
  const end = dayOf(info.feed_end_date);
  if (
    version !== versionOf(tag) ||
    start > version ||
    end < version ||
    table('agency')[0].agency_timezone !== 'Asia/Shanghai'
  )
    throw new Error('Inconsistent railway feed dates or time zone');
  const days: Record<string, string[]> = {};
  for (const { service_id: service, date, exception_type: kind } of table('calendar_dates')) {
    const day = dayOf(date);
    if (kind !== '1' || day < start || day > end || !/^S\d+$/.test(service)) throw new Error('Invalid rail service');
    const dates = (days[service] ??= []);
    if (dates.includes(day)) throw new Error('Duplicate service day');
    dates.push(day);
  }
  for (const dates of Object.values(days)) dates.sort();
  const sourced = Map.groupBy(
    readTable(coordinates.toString().replace(/^\uFEFF/, '')).filter(
      ({ station_name, lon, lat }) => station_name && lon && lat,
    ),
    ({ station_name }) => station_name,
  );
  const pinyin = new Map(
    table('translations')
      .filter(({ table_name, language }) => table_name === 'stops' && language === 'zh-Latn-pinyin')
      .map(({ record_id, translation }) => [record_id, translation]),
  );
  const codes = new Set<string>();
  const stops = table('stops').map(({ stop_id: code, stop_name: name, stop_lon, stop_lat }) => {
    if (!name || !(/^[A-Z]{3}$/.test(code) || (code === 'UUH/' && name === '徐州东')) || codes.has(code))
      throw new Error(`Invalid or repeated rail stop: ${code}`);
    codes.add(code);
    const [lon, lat] = [Number(stop_lon), Number(stop_lat)];
    /* The feed also has positions that it interpolated and does not mark. */
    const known = sourced
      .get(name)
      ?.some((row) => Math.abs(Number(row.lon) - lon) < 0.000002 && Math.abs(Number(row.lat) - lat) < 0.000002);
    const position: Point | undefined = known && Math.abs(lon) <= 180 && Math.abs(lat) <= 90 ? [lon, lat] : undefined;
    return { code, name, pinyin: pinyin.get(code), ...(position ? { position } : {}) };
  });
  const calls = new Map<string, Call[]>();
  for (const row of table('stop_times')) {
    const { trip_id: trip, stop_sequence: sequence, stop_id: code } = row;
    const list = calls.get(trip) ?? [];
    if (!codes.has(code) || String(list.length + 1) !== sequence) throw new Error(`Invalid stop sequence: ${trip}`);
    list.push([code, minutes(row.arrival_time), minutes(row.departure_time)]);
    calls.set(trip, list);
  }
  const trips: Edition['trips'] = [];
  const rejected: string[] = [];
  for (const { trip_id: trip, service_id: service, route_id: route, trip_short_name: short } of table('trips')) {
    const written = calls.get(trip);
    const list = written && overMidnight(written);
    const numbers = route.split('/');
    if (
      !/^[a-zA-Z0-9]+$/.test(trip) ||
      !Object.hasOwn(days, service) ||
      !list ||
      list.length < 2 ||
      !numbers.includes(short) ||
      numbers.some((number) => !/^[A-Z0-9]+$/.test(number))
    )
      throw new Error(`Invalid train: ${trip}`);
    calls.delete(trip);
    if (list.some(([, arrives, departs], i) => arrives > departs || (i > 0 && arrives < list[i - 1][2])))
      rejected.push(trip);
    else trips.push({ id: trip, numbers, service, stops: list });
  }
  if (calls.size || !trips.length) throw new Error('Rail timetable is incomplete');
  return {
    version,
    tag,
    digest: hash,
    coordinatesDigest: digest(coordinates),
    start,
    end,
    stops,
    days,
    trips,
    rejected,
  };
}

/** What a release lacks that the one before it had. */
export function checkCoverage(edition: Edition, prior?: Edition) {
  const { version, stops, days, trips, rejected } = edition;
  const codes = new Set(stops.map(({ code }) => code));
  const active = trips.filter(({ service }) => days[service].includes(version)).length;
  const known = prior?.stops.filter(({ code }) => codes.has(code)).length ?? 0;
  const gaps = [
    ...(prior && known < prior.stops.length * 0.9 ? [`${known} of ${prior.stops.length} stop codes are left`] : []),
    ...(prior && trips.length < prior.trips.length * 0.8
      ? [`${trips.length} of ${prior.trips.length} trips are left`]
      : []),
    ...(active < 8000 ? [`only ${active} trains leave on ${version}`] : []),
    ...(stops.filter(({ position }) => position).length < stops.length * 0.9 ? ['stops lack positions'] : []),
    ...(rejected.length > trips.length * 0.02 ? [`${rejected.length} trips go back in time`] : []),
  ];
  if (gaps.length) throw new Error(`Review the timetable ${version} before publishing it: ${gaps.join(', ')}`);
}

/** The newest release, unless it is the one that the network stores. */
export function candidate(
  { tag_name: tag, assets }: Release,
  stored: { version: string; digest?: string },
  today: string,
) {
  const version = versionOf(tag);
  if (version < stored.version || version > today) throw new Error(`The release ${tag} has an unexpected date`);
  const file = assets.find(({ name }) => name === archive);
  if (
    !file ||
    !/^sha256:[a-f0-9]{64}$/.test(file.digest) ||
    !Number.isSafeInteger(file.size) ||
    file.size < 100_000 ||
    file.size > 256 * mebibyte
  )
    throw new Error(`The release ${tag} has no valid ${archive}`);
  const sha256 = file.digest.slice(7);
  if (version > stored.version) return { tag, sha256 };
  if (sha256 !== stored.digest) throw new Error(`The release ${tag} has changed since it was stored`);
}

async function addEdition(tag: string, source: string, folder: string, work: string) {
  for (const [name, most] of [
    [archive, 256],
    [positions, 2],
  ] as const)
    if (statSync(join(source, name)).size > most * mebibyte) throw new Error(`${name} is too large`);
  const files: Record<string, string> = {};
  for (const key of tables)
    files[key] = (
      await program('unzip', ['-p', join(source, archive), `${key}.txt`], { within: 30_000, limit: 16 * mebibyte })
    ).text();
  const edition = editionOf(
    tag,
    files,
    readFileSync(join(source, positions)),
    digest(readFileSync(join(source, archive))),
  );
  const fileOf = (version: string) => join(folder, 'editions', `${version}.json.gz`);
  const before = readdirSync(join(folder, 'editions'))
    .map((name) => name.slice(0, 10))
    .filter((version) => version < edition.version)
    .sort()
    .at(-1);
  checkCoverage(edition, before ? readPacked<Edition>(fileOf(before)) : undefined);
  writePacked(fileOf(edition.version), edition);
  /* The places that the network will have, because a new edition can move a station or open one. */
  const { stations, subjects } = loadSource(data);
  const known = { stations: stations.all, cities: subjects.cities };
  const places = join(work, 'places.json.gz');
  writePacked(places, adapters[readManifest(id).adapter](id, folder, known).places);
  const script = fileURLToPath(new URL('../../extract/china/paths.py', import.meta.url));
  const routed = await program('uv', ['run', script, edition.version, '--places', places, '--folder', folder], {
    within: 20 * 60_000,
    limit: mebibyte,
  });
  console.log(routed.text());
  const { version, stops, trips, rejected } = edition;
  console.log(`${version}: ${stops.length} stops, ${trips.length} trips, ${rejected.length} left out for their times.`);
}

const gh = (args: string[], within: number, limit = mebibyte) =>
  program('gh', args, { grants: ['GH_TOKEN'], within, limit });

/** Adds the newest release to the extract, or the one with the tag from a folder that holds its two files. */
export async function addTimetable(open: () => Promise<string>, [tag, source]: string[]) {
  if (tag && !source) throw new Error(`Give a tag and the folder with ${archive} and ${positions}`);
  const work = mkdtempSync(join(tmpdir(), 'atlas-rail-'));
  try {
    if (tag) return await addEdition(tag, source, await open(), work);
    const release: Release = JSON.parse((await gh(['api', `repos/${repository}/releases/latest`], 30_000)).text());
    const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
    const next = candidate(release, readRelease(id)!.versions.cr, today);
    if (!next) return;
    await gh(['release', 'download', next.tag, '--repo', repository, '--pattern', archive, '--dir', work], 180_000);
    if (digest(readFileSync(join(work, archive))) !== next.sha256) throw new Error(`${archive} has another digest`);
    const path = `repos/${repository}/contents/${positions}?ref=${next.tag}`;
    const raw = await gh(['api', path, '-H', 'Accept: application/vnd.github.raw+json'], 45_000, 2 * mebibyte);
    await replace(join(work, positions), raw.stdout);
    await addEdition(next.tag, work, await open(), work);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
