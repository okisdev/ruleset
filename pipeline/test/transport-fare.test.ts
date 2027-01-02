import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { data } from '../src/paths.ts';
import { distancePrice, pricesBetween } from '../src/transport/fare.ts';
import type { FareTable, Mode } from '../src/transport/model.ts';
import type { Journey, Ride, Walk } from '../src/transport/plan.ts';
import { city, line, netOf } from './transport-sample.ts';

const [adult]: FareTable[] = JSON.parse(readFileSync(join(data, 'transport/sg-transit/fares.json'), 'utf8'));
const day = adult.from!;

interface Leg {
  mode: Mode;
  sign: string;
  km: number;
  board?: number;
  alight?: number;
  kind?: string;
}
const leg = (mode: Mode, sign: string, km: number, board?: number, alight?: number, kind?: string): Leg => ({
  mode,
  sign,
  km,
  board,
  alight,
  kind,
});
/** What a journey of some rides costs, with the times of each in minutes. */
function price(legs: Leg[], table = adult, date = day, walks: Walk[] = []) {
  const net = netOf({
    places: [],
    lines: legs.map(({ mode, sign }, i) => line(`line ${i}`, { mode, sign })),
    patterns: legs.map(({ kind }, i) => ({ id: `pattern ${i}`, lines: [], calls: [], ...(kind ? { kind } : {}) })),
  });
  const rides = legs.map(({ km, board, alight }, i): Ride => ({
    line: `line ${i}`,
    pattern: `pattern ${i}`,
    calls: [],
    index: 0,
    seconds: 0,
    kilometers: km,
    ...(board === undefined ? {} : { board: board * 60 }),
    ...(alight === undefined ? {} : { alight: alight * 60 }),
    basis: 'timetable',
  }));
  const journey: Journey = {
    legs: [...rides.slice(0, 1), ...walks, ...rides.slice(1)],
    seconds: 0,
    walking: 0,
    rides: 0,
  };
  return distancePrice(net, table, journey, date);
}

test('a band holds up to its last kilometer, and an express bus adds its surcharge once', () => {
  const { bands, surcharges } = adult.distance!;
  for (const [i, [most, rate]] of bands.entries()) {
    const km = most ?? 60;
    assert.equal(price([leg('metro', 'EW', km, 480, 520)]), rate, `${km} km`);
    assert.equal(price([leg('bus', '502', km, 480, 520, 'express')]), rate + surcharges.express, `${km} km express`);
    if (most !== null) assert.equal(price([leg('bus', '10', most + 0.01, 480, 520)]), bands[i + 1][1], `over ${km} km`);
  }
  assert.equal(price([leg('bus', '10', 0.1, 480, 482)]), 140);
  assert.equal(price([leg('light-rail', 'BP', 40.21, 480, 560)]), 270);
});

test('rides that join up pay for the sum of their kilometers', () => {
  assert.equal(
    price([
      leg('bus', '98', 1.5, 480, 486),
      leg('metro', 'EW', 6, 495, 508),
      leg('light-rail', 'BP', 2, 513, 519),
      leg('bus', '98', 1.2, 530, 536),
    ]),
    203,
  );
  assert.equal(price([leg('bus', '10', 1.1, 480, 485), leg('metro', 'DT', 2.1, 490, 497)]), 140);
});

test('a transfer has 45 minutes, and 15 from train to train', () => {
  const pair = (from: Mode, to: Mode, board: number) =>
    price([leg(from, 'A', 2, 480, 490), leg(to, 'B', 2, board, 560)]);
  for (const [from, to, last] of [
    ['bus', 'bus', 535],
    ['metro', 'bus', 535],
    ['bus', 'light-rail', 535],
    ['metro', 'metro', 505],
    ['metro', 'light-rail', 505],
  ] as [Mode, Mode, number][]) {
    assert.equal(pair(from, to, last), 151, `${from} to ${to}`);
    assert.equal(pair(from, to, last + 1), 280, `${from} to ${to}, late`);
  }
  assert.equal(pair('metro', 'metro', 490), 151);
});

test('a journey ends two hours after it began and after five transfers', () => {
  const long = [leg('bus', '10', 2, 480, 530), leg('metro', 'EW', 5, 540, 595)];
  assert.equal(price([...long, leg('bus', '14', 2, 600, 610)]), 195);
  assert.equal(price([...long, leg('bus', '14', 2, 601, 610), leg('bus', '16', 1, 620, 625)]), 181 + 140);
  const six = ['10', '14', '16', '36', '51', '65'].map((sign, i) => leg('bus', sign, 1, 480 + 10 * i, 485 + 10 * i));
  assert.equal(price(six), 172);
  assert.equal(price([...six, leg('bus', '85', 1, 540, 545)]), 172 + 140);
});

test('the same bus or a variant of it right after begins a new journey', () => {
  const after = (a: string, b: string) => price([leg('bus', a, 2, 480, 490), leg('bus', b, 2, 495, 505)]);
  assert.equal(after('98', '98'), 280);
  assert.equal(after('98', '98A'), 280);
  assert.equal(after('98a', '98B'), 280);
  assert.equal(after('10', '100'), 151);
  assert.equal(price([leg('light-rail', '98', 2, 480, 490), leg('bus', '98', 2, 495, 505)]), 151);
  assert.equal(
    price([leg('bus', '98', 1.5, 480, 485), leg('bus', '14', 1, 490, 495), leg('bus', '98', 1.5, 500, 505)]),
    151,
  );
});

test('a surcharge counts once in a journey and not in the next one', () => {
  const express = (km: number, board: number, alight: number, sign = '502') =>
    leg('bus', sign, km, board, alight, 'express');
  assert.equal(price([leg('bus', '10', 3, 480, 490), express(5, 500, 515)]), 288);
  assert.equal(price([express(4, 480, 495), express(4, 505, 520, '518')]), 288);
  assert.equal(price([express(4, 480, 495), leg('bus', '10', 2, 541, 550)]), 251 + 140);
});

test('a feeder bus counts for no more than its longest distance', () => {
  const { caps } = adult.distance!;
  assert.equal(price([leg('bus', '222', caps.feeder + 8, 480, 520, 'feeder')]), 140);
  assert.equal(price([leg('bus', '222', caps.feeder + 8, 480, 520, 'feeder'), leg('metro', 'EW', 1, 525, 530)]), 151);
});

test('transfers go on over midnight', () => {
  assert.equal(price([leg('metro', 'NS', 4, 1430, 1442), leg('bus', '190', 3, 1452, 1462)]), 181);
});

test('a walk between two rides changes no price, and a walk alone has none', () => {
  const walk: Walk = { from: 'a', to: 'b', kind: 'walk', metres: 300, seconds: 300 };
  assert.equal(price([leg('bus', '10', 2, 480, 490), leg('bus', '14', 2, 500, 510)], adult, day, [walk]), 151);
  assert.equal(price([], adult, day, [walk]), undefined);
});

test('a journey with a part that is not known has no price instead of a low one', () => {
  const known = leg('metro', 'NS', 2, 480, 490);
  assert.equal(price([known]), 140);
  for (const [what, unknown] of Object.entries({
    'no distance': leg('bus', '10', 0, 500, 510),
    'a distance below zero': leg('bus', '10', -1, 500, 510),
    'a distance that is no number': leg('bus', '10', NaN, 500, 510),
    'an estimate without times': leg('bus', '10', 2),
    'a ride that begins before the last one ended': leg('bus', '10', 2, 489, 510),
  }))
    assert.equal(price([known, unknown]), undefined, what);
  assert.equal(price([]), undefined);
});

test('a table that is not in force yet or has no distances gives no price', () => {
  const ride = [leg('metro', 'NS', 2, 480, 490)];
  assert.equal(price(ride, adult, '2026-12-25'), undefined);
  assert.equal(price(ride, { ...adult, distance: undefined, flat: [100] }), undefined);
});

const { places, lines, patterns, fares } = city();
const net = netOf({ places, lines, patterns });
const between = (from: string, to: string, tables = fares) =>
  pricesBetween(net, tables, from, to).map(({ table, rate }) => [table.id, ...rate]);

test('a table between zones answers in both directions and for a part of a station', () => {
  const rail = fares.filter(({ id }) => id === 'rail');
  assert.deepEqual(between('central', 'airport', rail), [['rail', 900, 450]]);
  assert.deepEqual(between('airport', 'central', rail), [['rail', 900, 450]]);
  assert.deepEqual(between('museums', 'central', rail), [['rail', 500, null]]);
});

test('a price for each direction is the one of the direction asked for', () => {
  const table: FareTable = { ...fares[0], pairs: { '1:3': 0, '3:1': 1 } };
  assert.deepEqual(between('central', 'airport', [table]), [['rail', 500, null]]);
  assert.deepEqual(between('airport', 'central', [table]), [['rail', 900, 450]]);
});

test('a pair without a price has no fare, and a product without one stays empty and never turns to zero', () => {
  assert.deepEqual(between('museum', 'airport', [fares[0]]), []);
  assert.deepEqual(between('central', 'park', [fares[0]]), []);
  assert.deepEqual(between('central', 'museum', [fares[0]]), [['rail', 500, null]]);
  assert.deepEqual(between('gate', 'lake'), []);
});

test('a flat fare counts only where its operator or line serves both ends', () => {
  assert.deepEqual(between('beach', 'cape'), [['coast', 200]]);
  assert.deepEqual(between('beach', 'gate'), []);
  const shore: FareTable = { ...fares[1], operators: undefined, lines: ['shore'] };
  assert.deepEqual(between('gate', 'lake', [shore]), [['coast', 200]]);
  assert.deepEqual(between('beach', 'cape', [shore]), []);
});
