import assert from 'node:assert/strict';
import test from 'node:test';
import type { Airport } from '../src/formats.ts';
import { readTable } from '../src/csv.ts';
import { compare } from '../src/refresh/airports.ts';
import { load, sample } from './sample.ts';

const row = (rest = {}) => ({
  type: 'large_airport',
  name: 'Example Airport',
  latitude_deg: '22.3',
  longitude_deg: '113.9',
  iso_country: 'HK',
  scheduled_service: 'yes',
  icao_code: 'VHHH',
  iata_code: 'HKG',
  ...rest,
});
const airport = {
  id: 'hk-example-airport',
  iata: 'HKG',
  icao: 'VHHH',
  region: 'hk',
  names: { en: 'Example Airport' },
  position: [113.9, 22.3],
} satisfies Partial<Airport>;

test('a quoted cell keeps its commas, quotes and line breaks', () => {
  assert.deepEqual(readTable('a,b,c\n1,"x, ""y""\nz",\r\n2,,"3"\n'), [
    { a: '1', b: 'x, "y"\nz', c: '' },
    { a: '2', b: '', c: '3' },
  ]);
});

test('an unchanged airport is left out of the review', () => {
  assert.deepEqual(compare([airport], [row()]), { gone: [], moved: [], missing: [] });
});

test('a review finds airports that closed, changed or are new', () => {
  const { gone, moved, missing } = compare(
    [
      airport,
      { ...airport, id: 'hk-first', iata: 'AAA', icao: 'VAAA' },
      { ...airport, id: 'hk-second', iata: 'BBB', icao: undefined },
    ],
    [
      row({ latitude_deg: '22.9' }),
      row({ iata_code: 'AAA', icao_code: 'VAAB', type: 'closed' }),
      row({ iata_code: 'CCC', icao_code: 'VCCC' }),
      row({ iata_code: 'DDD', icao_code: '', scheduled_service: 'no' }),
    ],
  );
  assert.deepEqual(
    gone.map(({ id, iata, now }) => [id, iata, now]),
    [
      ['hk-first', 'AAA', 'Example Airport, closed'],
      ['hk-second', 'BBB', null],
    ],
  );
  assert.deepEqual(
    moved.map(({ iata, icao, position }) => [iata, icao, position]),
    [
      [
        'HKG',
        undefined,
        [
          [113.9, 22.3],
          [113.9, 22.9],
        ],
      ],
      ['AAA', ['VAAA', 'VAAB'], undefined],
    ],
  );
  assert.deepEqual(
    missing.map(({ iata }) => iata),
    ['CCC'],
  );
});

test('an airport whose IATA code changed is found by its ICAO code', () => {
  assert.deepEqual(compare([{ ...airport, iata: 'ZZZ' }], [row()]), { gone: [], moved: [], missing: [] });
});

test('an airport that is closed or not open yet needs no scheduled flights, and its codes are known', () => {
  const closed = { ...airport, status: 'closed' as const };
  const planned = { ...airport, id: 'hk-planned', iata: undefined, icao: 'VHXX', status: 'planned' as const };
  assert.deepEqual(
    compare([closed, planned], [row({ type: 'closed' }), row({ iata_code: 'XXA', icao_code: 'VHXX' })]),
    {
      gone: [],
      moved: [],
      missing: [],
    },
  );
});

test('an airport is known by its name and has codes only while it holds them', () => {
  const files = sample();
  const [open] = load(files).subjects.airports;
  assert.deepEqual([open.id, open.iata, open.region, open.status], ['hk-hong-kong-airport', 'HKG', 'hk', undefined]);
  const { iata: _, icao: __, ...rest } = files['airports/hk.json']['hong-kong-airport'];
  for (const status of ['planned', 'construction', 'closed']) {
    files['airports/hk.json']['new-airport'] = { ...rest, status };
    const added = load(files).subjects.airports.find(({ id }) => id === 'hk-new-airport')!;
    assert.deepEqual([added.status, 'iata' in added, 'icao' in added], [status, false, false]);
  }
});
