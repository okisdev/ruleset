import { readFileSync, statSync } from 'node:fs';
import { replace } from '@okisdev/foundation/node';
import { isText } from '../directory/validation.ts';
import type { LiveNotice, LiveStatus } from '../transport/live.ts';
import type { Manifest, Place } from '../transport/model.ts';
import { readManifest, readPlaces, statusFile } from '../transport/store.ts';

/** What a source said about the network, at a time that has to be less than ten minutes ago. */
type Reader = (
  input: Record<string, unknown>,
  now: number,
  placeOf: (code: string) => string | undefined,
) => LiveNotice[];

const oldest = 600_000;
const levels = ['low', 'medium', 'high'] as const;

function field(value: unknown) {
  if (!isText(value) || value.length > 500) throw new Error('The observations have a field without a valid text');
  return value;
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The observations are not valid');
  return value as Record<string, unknown>;
}
function listOf(value: unknown) {
  if (!Array.isArray(value)) throw new Error('The observations lack a list');
  return value.map(record);
}

/** What the signs show for the line codes of LTA. */
const signs: Record<string, string[]> = { CEL: ['CC'], CGL: ['EW'], PLRT: ['PE', 'PW'], SLRT: ['SE', 'SW'] };
const signsOf = (line: string) => signs[line] ?? [line.replace(/^([A-Z]{2})L$/, '$1')];

/** The envelopes of LTA DataMall: TrainServiceAlerts, PCDRealTime and FacilitiesMaintenance. */
const lta: Reader = ({ alerts, crowding, lifts }, now, placeOf) => {
  const notices: LiveNotice[] = [];
  if (alerts) {
    const { Message, AffectedSegments } = record(record(alerts).value);
    const lines = [...new Set(listOf(AffectedSegments).flatMap(({ Line }) => signsOf(field(Line))))];
    for (const { Content } of listOf(Message))
      notices.push({ kind: 'service', ...(lines.length ? { lines } : {}), text: { name: field(Content) } });
  }
  if (crowding) {
    const busiest = new Map<string, LiveNotice & { kind: 'crowd' }>();
    for (const { StartTime, EndTime, CrowdLevel, Station } of listOf(record(crowding).value)) {
      const [start, until] = [StartTime, EndTime].map((time) => Date.parse(field(time)));
      const level = levels.find(([letter]) => letter === field(CrowdLevel).toLowerCase());
      const place = placeOf(field(Station));
      if (!(start <= now && now < until && until - start <= 1_800_000) || !level || !place) continue;
      const other = busiest.get(place)?.level;
      if (!other || levels.indexOf(level) > levels.indexOf(other))
        busiest.set(place, { kind: 'crowd', place, level, until });
    }
    notices.push(...busiest.values());
  }
  if (lifts)
    for (const { StationCode, LiftDesc } of listOf(record(lifts).value)) {
      const place = placeOf(field(StationCode));
      if (place) notices.push({ kind: 'lift', place, text: { name: field(LiftDesc) } });
    }
  if (!alerts && !crowding && !lifts) throw new Error('The observations are empty');
  return notices;
};
const readers: Record<string, Reader> = { lta };

export function observed(
  { id, live, signs: schemes = [] }: Pick<Manifest, 'id' | 'live' | 'signs'>,
  places: Pick<Place, 'id' | 'codes'>[],
  input: unknown,
  now: number,
): LiveStatus {
  const feed = live?.status;
  const read = feed?.format === 'file' ? readers[feed.source] : undefined;
  if (!read) throw new Error(`${id} takes no observations from a file`);
  const { updated: at, ...rest } = record(input);
  const updated = Date.parse(field(at));
  if (!(updated <= now && now - updated <= oldest))
    throw new Error('The observations are not from the last ten minutes');
  const byCode = new Map(
    places.flatMap((place) =>
      (place.codes ?? [])
        .filter(({ scheme, to }) => schemes.includes(scheme) && !to)
        .map(({ value }) => [value, place.id] as const),
    ),
  );
  return { updated, notices: read(rest, now, (code) => byCode.get(code)) };
}

if (import.meta.main) {
  const [id, file] = process.argv.slice(2);
  if (!id || !file || statSync(file).size > 4 * 1024 * 1024)
    throw new Error('Give a network and a file with its observations of at most 4 MiB');
  const status = observed(readManifest(id), readPlaces(id), JSON.parse(readFileSync(file, 'utf8')), Date.now());
  await replace(statusFile(id), JSON.stringify(status));
  console.log(`${id}: ${status.notices.length} notices of ${new Date(status.updated).toISOString()}`);
}
