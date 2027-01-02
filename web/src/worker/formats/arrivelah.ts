import type { LiveCall } from 'atlas-pipeline/transport/live';
import { type Format, listOf, recordOf, wordsOf } from './format.ts';

const loads = new Map<unknown, LiveCall['load']>([
  ['SEA', 'seats'],
  ['SDA', 'standing'],
  ['LSD', 'full'],
]);
const vehicles = new Map<unknown, LiveCall['vehicle']>([
  ['SD', 'single'],
  ['DD', 'double'],
  ['BD', 'bendy'],
]);
const past = 60_000;
const ahead = 4 * 3_600_000;

/** A bus without a known position comes with zeros. */
function positionOf({ lng, lat }: Record<string, unknown>): LiveCall['position'] {
  if (typeof lng !== 'number' || typeof lat !== 'number') return;
  return lng >= 103.4 && lng <= 104.3 && lat >= 1.1 && lat <= 1.7 ? [lng, lat] : undefined;
}

export const arrivelah: Format = {
  seconds: 20,
  source: ([stop]) => `https://arrivelah2.busrouter.sg/?id=${stop}`,
  read(answer, _keys, now) {
    const rows: (LiveCall & { time: number })[] = [];
    let supplied = false;
    for (const service of listOf(recordOf(answer.json()).services)) {
      const line = wordsOf(service.no);
      if (!/^[a-z0-9]{1,8}$/i.test(line)) throw new Error('Invalid service');
      for (const next of [service.next, service.next2 ?? service.subsequent, service.next3]) {
        if (!next) continue;
        const bus = recordOf(next);
        if (!bus.time) continue;
        supplied = true;
        const time = Date.parse(wordsOf(bus.time));
        if (!Number.isFinite(time) || time < now - past || time > now + ahead) continue;
        const monitored = bus.monitored === 1;
        const to = wordsOf(bus.destination_code);
        rows.push({
          line,
          to: /^\d{5}$/.test(to) ? to : undefined,
          visit: Number(bus.visit_number) === 2 ? 2 : 1,
          monitored,
          time,
          position: monitored ? positionOf(bus) : undefined,
          load: loads.get(bus.load),
          vehicle: vehicles.get(bus.type),
          accessible: bus.feature === 'WAB',
        });
      }
    }
    if (supplied && !rows.length) throw new Error('Expired arrivals');
    return { updated: now, rows: rows.sort((a, b) => a.time - b.time) };
  },
};
