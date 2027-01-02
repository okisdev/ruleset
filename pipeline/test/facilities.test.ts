import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { data } from '../src/paths.ts';
import { checkFacilities, type Facility } from '../src/subjects/facilities.ts';
import type { Terminal } from '../src/subjects/terminals.ts';

const rows: Facility[] = JSON.parse(readFileSync(join(data, 'travel/facilities.json'), 'utf8'));
const directory = join(data, 'airports');
const airports = new Set(
  readdirSync(directory)
    .filter((file) => file.endsWith('.json'))
    .flatMap((file) =>
      Object.keys(JSON.parse(readFileSync(join(directory, file), 'utf8'))).map((key) => `${file.slice(0, -5)}-${key}`),
    ),
);
const lounge = rows.find((row) => row.kind === 'lounge')!;

test('each hub has a lounge with entry conditions and every facility belongs to a listed airport', () => {
  checkFacilities(rows, airports);
  for (const airport of [
    'hk-hong-kong-international-airport',
    'jp-kansai-international-airport',
    'jp-narita-international-airport',
    'kr-incheon-international-airport',
    'sg-singapore-changi-airport',
    'tw-taiwan-taoyuan-international-airport',
  ])
    assert.ok(
      rows.some((row) => row.airport === airport && row.kind === 'lounge' && row.eligibility),
      airport,
    );
  assert.deepEqual(
    new Set(rows.map((row) => row.kind)),
    new Set([
      'lounge',
      'transit-hotel',
      'rest-pod',
      'shower',
      'left-luggage',
      'atm',
      'foreign-exchange',
      'wifi',
      'car-hire',
    ]),
  );
});

test('facilities use the same terminal names as the airport guide where it lists terminals', () => {
  const terminals: Terminal[] = JSON.parse(readFileSync(join(data, 'travel/terminals.json'), 'utf8'));
  for (const row of rows) {
    const here = terminals.filter((t) => t.airport === row.airport);
    if (row.terminal && here.length)
      assert.ok(
        here.some((t) => t.terminal === row.terminal),
        row.id,
      );
  }
});

test('lounge hours lead to the published source even when access rules are on a separate page', () => {
  for (const row of rows.filter((f) => f.kind === 'lounge'))
    assert.ok(row.hours && row.sources.includes(row.hours), row.id);
  assert.throws(() => checkFacilities([{ ...lounge, hours: 'https://example.com/' }], airports), /hours/);
});

test('a transfer passenger can distinguish the transit hotel from the public capsule hotel in each Incheon terminal', () => {
  for (const terminal of ['T1', 'T2']) {
    const here = rows.filter((row) => row.airport === 'kr-incheon-international-airport' && row.terminal === terminal);
    assert.ok(here.some((row) => row.kind === 'transit-hotel' && row.side === 'airside'));
    assert.ok(here.some((row) => row.kind === 'rest-pod' && row.side === 'landside'));
  }
});

test('a facility needs a distinct ID, valid names, a known airport and a valid location', () => {
  assert.throws(() => checkFacilities([], airports), /array/);
  assert.throws(() => checkFacilities([lounge, lounge], airports), /duplicate/);
  assert.throws(() => checkFacilities([lounge], new Set()), /airport/);
  for (const [field, value] of Object.entries({
    id: 'bad id',
    airport: 'HKG',
    terminal: ' ',
    level: 4,
    nearGate: '',
    kind: 'unknown',
    side: 'outside',
    checked: '2026-02-29',
    other: 'unexpected',
  }))
    assert.throws(() => checkFacilities([{ ...lounge, [field]: value }], airports), new RegExp(field, 'i'));
  for (const [tag, text, message] of [
    ['en', '贵宾室', /under en is in English/],
    ['zh-Hans', '', /under zh-Hans needs a tag of a language/],
    ['zh-Hant', 'two\nlines', /under zh-Hant needs a tag of a language/],
  ] as const)
    assert.throws(() => checkFacilities([{ ...lounge, names: { ...lounge.names, [tag]: text } }], airports), message);
});

test('a lounge must cite its eligibility page, and a facility without entry conditions needs no such link', () => {
  for (const eligibility of [undefined, '', 'https://example.com/other'])
    assert.throws(() => checkFacilities([{ ...lounge, eligibility }], airports), /eligibility/);
  const wifi = rows.find((row) => row.kind === 'wifi')!;
  checkFacilities([{ ...wifi, eligibility: undefined }], airports);
  assert.throws(
    () => checkFacilities([{ ...wifi, eligibility: 'https://example.com/other' }], airports),
    /eligibility/,
  );
});

test('sources are distinct public HTTPS URLs without credentials or IATA domains', () => {
  const source = lounge.sources[0];
  const invalid = [
    'http://example.com/lounge',
    'https://user@example.com/lounge',
    'https://iata.org/',
    'https://www.IATA.org./lounge',
    'https://example.com/bad link',
  ];
  for (const sources of [[], [source, source], ...invalid.map((url) => [source, url])])
    assert.throws(() => checkFacilities([{ ...lounge, sources }], airports), /sources/);
});
