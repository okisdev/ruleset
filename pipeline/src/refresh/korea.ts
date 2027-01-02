import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDate } from '../directory/validation.ts';
import { download } from '../download.ts';
import type { CodeHistory, Flight, Subjects } from '../formats.ts';
import { data } from '../paths.ts';
import { permits } from '../subjects/code-history.ts';
import { clock, flightNumber } from '../subjects/flights.ts';
import { readTable } from '../csv.ts';

const international = 'https://www.data.go.kr/data/15003087/fileData.do';
const domestic = 'https://www.data.go.kr/data/15043890/fileData.do';
const weekdays = '월화수목금토일';
const day = 86_400_000;
const iso = (date: number) => new Date(date * day).toISOString().slice(0, 10);
const weekday = (date: number) => new Date(date * day).getUTCDay() || 7;
type Directory = Pick<Subjects, 'airlines' | 'airports'>;

async function release(url: string) {
  const page = String(await download(url));
  const metadata = page.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)?.[1];
  const dataset = metadata && JSON.parse(metadata);
  if (
    dataset?.url !== url ||
    dataset.creator?.name !== '한국공항공사' ||
    dataset.license?.name !== '이용허락범위 제한 없음' ||
    dataset.encodingFormat !== 'CSV'
  )
    throw new Error(`${url}: verify Korea Airports Corporation data and reuse terms`);
  const form = page.match(/fn_fileDataDown\('(\d+)',\s*'(uddi:[a-f0-9-]+)'/);
  const count = Number(page.match(/전체 행<\/strong>\s*<div class="value">(\d+)<\/div>/)?.[1]);
  if (!form || form[1] !== dataset.identifier || !count) throw new Error(`${url}: missing timetable download details`);
  const query = new URLSearchParams({ publicDataPk: form[1], publicDataDetailPk: form[2] }).toString();
  const file = JSON.parse(String(await download(`https://www.data.go.kr/tcs/dss/selectFileDataDownload.do?${query}`)));
  if (file.status !== true || !/^FILE_\d+$/.test(file.atchFileId) || file.fileDetailSn !== '1')
    throw new Error(`${url}: missing timetable attachment`);
  const bytes = await download(
    `https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=${file.atchFileId}&fileDetailSn=1`,
  );
  return { csv: new TextDecoder('euc-kr', { fatal: true }).decode(bytes), count };
}

/** Extend each weekly pattern only while every included and excluded day still agrees with the timetable. */
function periods(dates: number[]) {
  const scheduled = new Set(dates);
  const result: Pick<Flight, 'start' | 'end' | 'days'>[] = [];
  let index = 0;
  while (index < dates.length) {
    const first = dates[index];
    const days: number[] = [];
    for (let date = first; date <= dates.at(-1)!; date++) {
      if (date >= first + 7 && scheduled.has(date) !== scheduled.has(date - 7)) break;
      if (!scheduled.has(date)) continue;
      if (date < first + 7) days.push(weekday(date));
      index++;
    }
    const start = iso(first),
      end = iso(dates[index - 1]);
    result.push({ start, end, ...(start === end ? {} : { days: days.sort((a, b) => a - b).join('') }) });
  }
  return result;
}

function koreanSchedule({ airlines, airports }: Directory, csv: string, count: number, history: CodeHistory) {
  const rows = readTable(csv.trim());
  const fields = [
    '항공사',
    '운항편명',
    '출발공항',
    '도착공항',
    '출발시간',
    '도착시간',
    '운항요일',
    '시작일자',
    '종료일자',
  ];
  if (!rows.length || rows.length !== count || fields.some((key) => !(key in rows[0])))
    throw new Error('Incomplete Korean timetable');
  const carriers = Map.groupBy(
    airlines.flatMap((a) => a.icao.map((code) => ({ code, a }))),
    (r) => r.code,
  );
  const regions = new Map(airports.map((a) => [a.iata, a.region]));
  const holders = new Map(airports.map((a) => [a.iata, a.id]));
  const flights: Flight[] = [];
  const legs = Map.groupBy(rows, (r) => [r.항공사, r.운항편명, r.출발공항, r.도착공항].join(' '));
  for (const records of legs.values()) {
    const { 항공사, 운항편명: number, 출발공항: from, 도착공항: to } = records[0];
    const matches = carriers.get(항공사);
    if (matches?.length !== 1) continue;
    const { id, region, cargo, iata } = matches[0].a;
    if (
      cargo ||
      !iata.includes(number.slice(0, 2)) ||
      !flightNumber.test(number) ||
      /[A-Z]$/.test(number) ||
      from === to ||
      !regions.has(from) ||
      !regions.has(to) ||
      (regions.get(from) !== 'kr' && regions.get(to) !== 'kr')
    )
      continue;
    const calendar = new Map<number, (typeof rows)[number] | null>();
    for (const row of records) {
      const { 시작일자: start, 종료일자: end, 운항요일: days, 출발시간: departure, 도착시간: arrival } = row;
      const first = Date.parse(start) / day,
        last = Date.parse(end) / day;
      if (
        !isDate(start) ||
        !isDate(end) ||
        first > last ||
        last - first > 366 ||
        !days ||
        !/^월?화?수?목?금?토?일?$/.test(days) ||
        !clock.test(departure) ||
        !clock.test(arrival)
      )
        throw new Error(`Invalid Korean timetable for ${number}`);
      for (let date = first; date <= last; date++) {
        if (!days.includes(weekdays[weekday(date) - 1])) continue;
        const prior = calendar.get(date);
        if (prior === null) continue;
        if (prior && (prior.출발시간 !== departure || prior.도착시간 !== arrival)) calendar.set(date, null);
        else if (!prior || first !== last) calendar.set(date, row);
      }
    }
    // Isolated movements include ferry flights. Overnight arrivals lack an explicit local departure date.
    const dates = [...calendar.keys()].filter((date) => {
      const row = calendar.get(date);
      return row && row.시작일자 !== row.종료일자 && (regions.get(from) === 'kr' || row.출발시간 < row.도착시간);
    });
    const times = Map.groupBy(
      dates.sort((a, b) => a - b),
      (date) => {
        const row = calendar.get(date)!;
        return row.출발시간 + ' ' + row.도착시간;
      },
    );
    for (const [timeslot, operating] of times) {
      const [departure, arrival] = timeslot.split(' ');
      for (const period of periods(operating)) {
        const { start, end } = period;
        if (!permits(history.airlines, number.slice(0, 2), id, region, start, end)) continue;
        if (
          ![from, to].every((code) => permits(history.airports, code, holders.get(code) ?? '', undefined, start, end))
        )
          continue;
        flights.push({ id, region, from, to, number, ...period, departure, arrival });
      }
    }
  }
  if (!flights.length) throw new Error('No matching Korean passenger flights');
  return flights;
}

/** Credit Korea Airports Corporation when redistributing its domestic and international schedules. */
export async function refreshKorea(subjects: Directory) {
  const tables = await Promise.all([international, domestic].map(release));
  const history: CodeHistory = JSON.parse(readFileSync(join(data, 'code-history.json'), 'utf8'));
  const flights = tables.flatMap(({ csv, count }) => koreanSchedule(subjects, csv, count, history));
  flights.sort(
    (a, b) =>
      a.id.localeCompare(b.id, 'en') ||
      a.from.localeCompare(b.from, 'en') ||
      a.to.localeCompare(b.to, 'en') ||
      a.number.localeCompare(b.number, 'en') ||
      a.start.localeCompare(b.start, 'en'),
  );
  const start = flights.map((f) => f.start).sort()[0];
  const end = flights
    .map((f) => f.end)
    .sort()
    .at(-1)!;
  return { source: 'kr' as const, start, end, flights };
}
