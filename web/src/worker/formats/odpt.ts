import type { LiveNotice, LiveTrain } from 'atlas-pipeline/transport/live';
import { type Format, listOf, recordOf, wordsOf } from './format.ts';

const root = 'https://api-public.odpt.org/api/v4';
const slack = 60_000;

const timeOf = (value: unknown) =>
  typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    ? Date.parse(value)
    : NaN;

/** When a record was made, unless it is no longer valid. One that does not say how long it is valid has its age limited. */
function madeAt(row: Record<string, unknown>, now: number, oldest: number) {
  const made = timeOf(row['dc:date']);
  const valid = timeOf(row['dct:valid']);
  const until = Number.isFinite(valid) ? valid + slack : made + oldest;
  return made <= now + slack && now <= until ? made : undefined;
}

const nameOf = (value: unknown) => wordsOf(value).split(/[.:]/).at(-1) || undefined;

/** Its code starts with the operator, which is another one where trains run through. */
function stationOf(value: unknown) {
  const [first] = Array.isArray(value) ? value : [value];
  return wordsOf(first).replace('odpt.Station:', '') || undefined;
}

const normalIn = {
  ja: /遅延はありません|平常運転|平常通り|平常どおり|支障はありません/,
  en: /\b(?:normal\s+operation|no\s+delays?|operating\s+normally)\b/i,
};
type Said = Record<keyof typeof normalIn, string>;
function saidIn(value: unknown): Said {
  const { ja, en } = value ? recordOf(value) : {};
  return { ja: wordsOf(ja), en: wordsOf(en) };
}
const languages = ['ja', 'en'] as const;
const isNormal = (status: Said, text: Said) =>
  languages.every((language) => !status[language] || normalIn[language].test(status[language])) &&
  languages.some((language) => normalIn[language].test(text[language] || status[language]));

export const odptStatus: Format = {
  seconds: 30,
  source: (operators) =>
    `${root}/odpt:TrainInformation?odpt:operator=${operators.map((name) => `odpt.Operator:${name}`).join(',')}`,
  read(answer, operators, now) {
    let updated = 0;
    const notices = listOf(answer.json(), 40).flatMap((row): (LiveNotice & { lines: [string] })[] => {
      const [, line, operator] = /^odpt\.Railway:(([^.]+)\..+)$/.exec(wordsOf(row['odpt:railway'])) ?? [];
      const made = madeAt(row, now, 15 * 60_000);
      if (!operators.includes(operator) || !made) return [];
      const status = saidIn(row['odpt:trainInformationStatus']);
      const text = saidIn(row['odpt:trainInformationText']);
      const [local, name] = languages.map((language) => text[language] || status[language]);
      if (!local && !name) return [];
      updated = Math.max(updated, made);
      const began = timeOf(row['odpt:timeOfOrigin']);
      return [
        {
          kind: 'service',
          lines: [line],
          ...(isNormal(status, text) ? { normal: true } : {}),
          text: { ...(local ? { local } : {}), ...(name ? { name } : {}) },
          ...(Number.isFinite(began) ? { published: began } : {}),
        },
      ];
    });
    if (!notices.length) throw new Error('Missing or expired status');
    return { updated, notices: notices.sort((a, b) => a.lines[0].localeCompare(b.lines[0], 'en')) };
  },
};

export const odptTrains: Format = {
  seconds: 15,
  source: ([line]) => `${root}/odpt:Train?odpt:railway=odpt.Railway:${line}`,
  read(answer, [line], now) {
    const rows = listOf(answer.json(), 250);
    /* At night, and always on lines that tell no positions, the list is empty. */
    if (!rows.length) return { updated: now, trains: [] };
    const trains = rows.flatMap((row): LiveTrain[] => {
      const updated = madeAt(row, now, 10 * 60_000);
      const number = wordsOf(row['odpt:trainNumber']);
      const from = stationOf(row['odpt:fromStation']);
      if (row['odpt:railway'] !== `odpt.Railway:${line}` || !updated || !number || !from) return [];
      const delay = Number(row['odpt:delay']);
      return [
        {
          number,
          kind: nameOf(row['odpt:trainType']) ?? 'Local',
          direction: nameOf(row['odpt:railDirection']),
          from,
          to: stationOf(row['odpt:toStation']),
          origin: stationOf(row['odpt:originStation']),
          destination: stationOf(row['odpt:destinationStation']),
          delay: delay >= 0 && delay <= 86_400 ? Math.round(delay) : 0,
          updated,
        },
      ];
    });
    if (!trains.length) throw new Error('Expired train positions');
    trains.sort(
      (a, b) =>
        (a.direction ?? '').localeCompare(b.direction ?? '', 'en') ||
        a.from.localeCompare(b.from, 'en') ||
        a.number.localeCompare(b.number, 'en'),
    );
    return { updated: Math.max(...trains.map(({ updated }) => updated)), trains };
  },
};
