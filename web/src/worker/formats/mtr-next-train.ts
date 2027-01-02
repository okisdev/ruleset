import type { LiveBoard, LiveCall } from 'atlas-pipeline/transport/live';
import { type Format, hongKongTime, listOf, recordOf, titlesOf, wordsOf } from './format.ts';

const oldest = 45_000;
const most = 80;

const platformOf = (value: unknown) => (typeof value === 'number' ? String(value) : wordsOf(value));

/** Light Rail counts the minutes from the time of the whole answer. */
function lightRail(input: Record<string, unknown>, updated: number): LiveCall[] {
  return listOf(input.platform_list, most).flatMap(({ platform_id, route_list = [] }) => {
    const platform = platformOf(platform_id);
    if (!/^\d{1,2}$/.test(platform)) throw new Error('Invalid platform');
    return listOf(route_list, most).map((train): LiveCall => {
      const special = train.special === 1;
      const line = wordsOf(special ? train.additionalInfo1 : train.route_no);
      const due = wordsOf(train.time_en);
      if (!line || !due || !wordsOf(train.dest_en)) throw new Error('Invalid Light Rail train');
      const minutes = /^(\d+)\s*min/i.exec(due)?.[1];
      return {
        line,
        platform,
        towards: titlesOf(train.dest_en, train.dest_ch),
        ...(minutes ? { time: updated + Number(minutes) * 60_000 } : { label: titlesOf(due, train.time_ch) }),
        cars: train.train_length === 1 || train.train_length === 2 ? train.train_length : undefined,
        remark: titlesOf(train.routeRemarkEng2, train.routeRemarkChi2),
        ...(special ? { special } : {}),
        ...(train.arrival_departure === 'D' ? {} : { arrives: true }),
        ...(train.stop === 1 ? { stopped: true } : {}),
      };
    });
  });
}

function heavyRail(line: string, trains: Record<string, unknown>[], now: number): LiveCall[] {
  return trains.flatMap((train): LiveCall[] => {
    const time = hongKongTime(train.time);
    const platform = platformOf(train.plat);
    const goal = wordsOf(train.dest);
    if (!/^[A-Z]{3}$/.test(goal) || !platform || !Number.isFinite(time) || time > now + 86_400_000)
      throw new Error('Invalid prediction');
    if (time < now - 30_000) return [];
    return [
      {
        line,
        platform,
        to: `${line}-${goal}`,
        time,
        via: train.route === 'RAC' ? `${line}-RAC` : undefined,
        ...((train.timeType ?? train.timetype) === 'D' ? {} : { arrives: true }),
      },
    ];
  });
}

export const mtrNextTrain: Format = {
  seconds: 10,
  source([key]) {
    const [line, station] = key.split('-');
    const root = 'https://rt.data.gov.hk/v1/transport/mtr';
    return line === 'LR'
      ? `${root}/lrt/getSchedule?station_id=${station}&with_special=1`
      : `${root}/getSchedule.php?line=${line}&sta=${station}`;
  },
  read(answer, [key], now) {
    const input = recordOf(answer.json());
    let updated = hongKongTime(input.sys_time ?? input.system_time ?? input.timestamp);
    if (!Number.isFinite(updated) || updated > now + 15_000 || now - updated > oldest) throw new Error('Expired board');
    const board: LiveBoard = {
      updated,
      rows: [],
      ...(input.isdelay === 'Y' || input.Isdelay === 'Y' ? { delayed: true } : {}),
    };
    if (input.status === 0) {
      if (input.error && recordOf(input.error).errorCode === 'NT-204') return { ...board, unknown: true };
      const message = wordsOf(input.message);
      if (input.url && message) return { ...board, message };
      throw new Error('No train service');
    }
    if (input.status !== 1) return { ...board, unknown: true };

    const [line] = key.split('-');
    let rows: LiveCall[];
    if (line === 'LR') rows = lightRail(input, updated);
    else {
      const station = recordOf(recordOf(input.data)[key]);
      const predicted = hongKongTime(station.curr_time ?? input.curr_time);
      if (!Number.isFinite(predicted) || Math.abs(now - predicted) > oldest) throw new Error('Expired predictions');
      updated = Math.min(updated, predicted);
      const directions = [station.UP, station.DOWN].filter((trains) => trains !== undefined);
      if (!directions.length) throw new Error('Missing directions');
      const trains = directions.flatMap((list) => listOf(list, most));
      rows = heavyRail(line, trains, now);
    }
    rows.sort(
      (a, b) => a.platform!.localeCompare(b.platform!, 'en', { numeric: true }) || (a.time ?? 0) - (b.time ?? 0),
    );
    return { ...board, updated, rows };
  },
};
