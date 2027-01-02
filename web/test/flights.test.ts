import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GeoJSONVT } from '@maplibre/geojson-vt';
import type { Airport, FlightCatalog, PageDirectory } from 'atlas-pipeline/formats';
import { flightsOf } from '../src/page/flights.ts';

const { airports }: { airports: Airport[] } = JSON.parse(
  readFileSync(new URL('../../dist/latest/catalog/airports.json', import.meta.url), 'utf8'),
);

test('a network has one dot per endpoint and a separate frame for each selectable leg', () => {
  const { data, routes, bounds, stops } = flightsOf(airports, ['HKG-TPE', 'TPE-SFO', 'HKG-TPE', 'HKG-HKG', 'TPE-???']);
  assert.deepEqual([...routes.keys()], ['HKG-TPE', 'TPE-SFO']);
  assert.deepEqual([...stops.keys()], ['HKG', 'TPE', 'SFO']);
  const points = data.features.filter(({ geometry }) => geometry.type === 'Point');
  assert.equal(points.length, 3);
  assert.equal(points.find(({ properties }) => properties?.code === 'TPE')?.properties?.count, 2);
  assert.ok(bounds);
  const local = routes.get('HKG-TPE')!;
  assert.ok(local[2] - local[0] < 8);
  assert.equal(bounds[0], local[0]);
  assert.ok(bounds[2] > 230 && bounds[2] < 240);
});

test('both directions across the Pacific curve north and draw only in the two outer tile columns', () => {
  for (const code of ['NRT-SFO', 'SFO-NRT']) {
    const { data, bounds } = flightsOf(airports, [code]);
    assert.ok(bounds);
    const [west, , east, north] = bounds;
    assert.ok(west > 140 && east > 180 && east - west < 98);
    assert.ok(north > 48 && north < 49);
    const line = data.features[0].geometry;
    assert.equal(line.type, 'LineString');
    assert.equal(Math.max(...line.coordinates.map(([, lat]) => lat)), north);
    const tiles = new GeoJSONVT(data, { promoteId: 'code' });
    const columns = [0, 1, 2, 3].filter((x) => tiles.getTile(2, x, 1)?.features.some(({ id }) => id === code));
    assert.deepEqual(columns, [0, 3]);
  }
});

test('a route spanning the largest gap between airports stays inside the network frame', () => {
  const { bounds } = flightsOf(
    [
      { iata: 'AAA', position: [-170, 0] },
      { iata: 'BBB', position: [-10, 0] },
      { iata: 'CCC', position: [90, 0] },
    ],
    ['AAA-BBB', 'BBB-CCC'],
  );
  assert.ok(bounds);
  assert.equal(bounds[0], -170);
  assert.equal(bounds[2], 90);
});

test('empty or unresolved legs produce no phantom airports or invalid camera bounds', () => {
  for (const codes of [[], ['HKG-???'], ['TPE-TPE']]) {
    const { data, bounds } = flightsOf(airports, codes);
    assert.equal(bounds, undefined);
    assert.deepEqual(data.features, []);
  }
});

test('polar arcs stay inside Mercator and a network spanning every longitude fits one world', () => {
  const { bounds, routes, data } = flightsOf(
    [
      { iata: 'AAA', position: [-120, 60] },
      { iata: 'BBB', position: [0, 60] },
      { iata: 'CCC', position: [120, 60] },
      { iata: 'DDD', position: [180, 60] },
    ],
    ['AAA-BBB', 'BBB-CCC', 'CCC-AAA', 'BBB-DDD'],
  );
  assert.ok(bounds);
  assert.equal(bounds[2] - bounds[0], 360);
  assert.ok(routes.get('BBB-DDD')![3] > 85);
  for (const { geometry } of data.features)
    if (geometry.type === 'LineString')
      for (const [lng, lat] of geometry.coordinates) {
        assert.ok(Number.isFinite(lng));
        assert.ok(Math.abs(lat) < 85.052);
      }
});

test('the assembled directory connects either end of a route and isolates marketing flights', async () => {
  const { networkOf } = await import('../src/page/airways.ts');
  const read = (file: string) => JSON.parse(readFileSync(new URL('../../dist/' + file, import.meta.url), 'utf8'));
  const directory: PageDirectory = read('page.json');
  const catalog: FlightCatalog = read('latest/catalog/flights.json');
  assert.match(catalog.notice, /DATA.GOV.HK/);
  assert.match(catalog.notice, /Taoyuan/);
  assert.match(catalog.notice, /Bureau of Transportation/);
  const network = networkOf(directory, catalog, { id: 'cathay-pacific', place: 'hk' });
  assert.equal(network.pairs.filter((p) => p.code === 'HKG-TPE').length, 1);
  assert.ok(network.cities > 1 && network.regions > 1);
  assert.ok(networkOf(directory, catalog, { airport: 'TPE' }).airlines.some((b) => b.id === 'cathay-pacific'));
  assert.deepEqual(networkOf(directory, catalog, { id: 'cathay-pacific', place: 'us' }).legs, []);
  assert.deepEqual(networkOf(directory, catalog, { airport: 'XXX' }).legs, []);
  assert.deepEqual(
    catalog.feeds.map((feed) => feed.source),
    ['hk', 'kr', 'tpe', 'tw', 'us'],
  );
  assert.equal(
    new Set(catalog.feeds.flatMap((feed) => feed.flights.map((r) => [r.id, r.region, r.from, r.to].join(' ')))).size,
    directory.flightLegs,
  );
});

test('through flights follow stop order in either direction and match leading zeroes', async () => {
  const { networkOf, connectionOf } = await import('../src/page/airways.ts');
  const directory: PageDirectory = JSON.parse(readFileSync(new URL('../../dist/page.json', import.meta.url), 'utf8'));
  const period = { start: '2026-12-15', end: '2026-12-15' };
  const base = { ...period, id: 'cathay-pacific', region: 'hk', departure: '08:30' };
  const hk = {
    ...base,
    number: 'CX564',
    from: 'HKG',
    to: 'TPE',
    itinerary: ['HKG', 'TPE', 'KIX'],
    shares: ['JL7054', 'QR4971'],
  };
  const back = { ...base, number: 'CX565', from: 'TPE', to: 'HKG', itinerary: ['KIX', 'TPE', 'HKG'] };
  const evidence = { checked: '2026-12-16', coverage: 'partial' as const, sources: ['https://example.org/'] };
  const catalog: FlightCatalog = {
    notice: 'sample',
    feeds: [
      {
        source: 'hk',
        ...period,
        ...evidence,
        dateBasis: 'airport',
        airport: 'HKG',
        flights: [hk, back, { ...base, number: 'CX008', from: 'HKG', to: 'TPE' }],
      },
      {
        source: 'tpe',
        ...period,
        ...evidence,
        dateBasis: 'departure',
        flights: [
          { ...base, number: 'CX564', from: 'TPE', to: 'KIX' },
          { ...base, number: 'CX565', from: 'KIX', to: 'TPE' },
        ],
      },
    ],
  };
  const find = (flight: string, id = 'cathay-pacific') => networkOf(directory, catalog, { id, flight });
  assert.deepEqual(
    find('CX564').pairs.map((p) => p.code),
    ['HKG-TPE', 'TPE-KIX'],
  );
  assert.deepEqual(
    find('CX565').pairs.map((p) => p.code),
    ['KIX-TPE', 'TPE-HKG'],
  );
  assert.equal(connectionOf(find('CX564'), 'KIX-TPE')?.code, 'TPE-KIX');
  assert.equal(connectionOf(find('CX564'), 'TPE-XXX'), undefined);
  const both = find('CX564');
  both.pairs.push(...find('CX565').pairs);
  for (const pair of both.pairs) assert.equal(connectionOf(both, pair.code), pair);
  assert.deepEqual(find('CX8').legs, [{ from: 'HKG', to: 'TPE' }]);
  assert.deepEqual(
    find('JL7054', 'jal').airlines.map((b) => b.id),
    ['cathay-pacific'],
  );
  assert.deepEqual(find('QR4971', 'qatar-airways-cargo').legs, []);
  assert.equal(find('QR4971', 'qatar-airways').legs.length, 1);
  assert.deepEqual(networkOf(directory, catalog, { airport: 'KIX', flight: 'CX564' }).legs, [
    { from: 'TPE', to: 'KIX' },
  ]);
  assert.deepEqual(networkOf(directory, catalog, { id: 'jal' }).legs, []);
  const ambiguous = {
    ...directory,
    airlines: [...directory.airlines, { id: 'duplicate', region: 'xx', iata: ['JL'], icao: [] }],
  };
  assert.deepEqual(networkOf(ambiguous, catalog, { id: 'jal', flight: 'JL7054' }).legs, []);
});

test('the legs of a through flight follow its itinerary where the alphabet does not', async () => {
  const { networkOf } = await import('../src/page/airways.ts');
  const directory: PageDirectory = JSON.parse(readFileSync(new URL('../../dist/page.json', import.meta.url), 'utf8'));
  const period = { start: '2026-12-15', end: '2026-12-15' };
  const leg = { ...period, id: 'cathay-pacific', region: 'hk', number: 'CX566', departure: '08:30' };
  const itinerary = ['TPE', 'KIX', 'ICN'];
  const catalog: FlightCatalog = {
    notice: 'sample',
    feeds: [
      {
        source: 'tpe',
        ...period,
        dateBasis: 'departure',
        coverage: 'partial',
        checked: '2026-12-16',
        sources: ['https://example.org/'],
        flights: [
          { ...leg, from: 'KIX', to: 'ICN', itinerary },
          { ...leg, from: 'TPE', to: 'KIX', itinerary },
        ],
      },
    ],
  };
  const { pairs } = networkOf(directory, catalog, { id: 'cathay-pacific', flight: 'CX566' });
  assert.deepEqual(
    pairs.map(({ code }) => code),
    ['TPE-KIX', 'KIX-ICN'],
  );
});

test('an airport without a code has no flights, and one with a code is known by its own ID', async () => {
  const { networkOf } = await import('../src/page/airways.ts');
  const read = (file: string) => JSON.parse(readFileSync(new URL('../../dist/' + file, import.meta.url), 'utf8'));
  const directory: PageDirectory = read('page.json');
  const catalog: FlightCatalog = read('latest/catalog/flights.json');
  const { pairs, legs } = networkOf(directory, catalog, { airport: 'HKG' });
  assert.ok(pairs.every(({ from, to }) => [from, to].some(({ id }) => id === 'hk-hong-kong-international-airport')));
  assert.ok(legs.length > 50 && legs.every(({ from }) => from === 'HKG'));
  const closed = { ...directory, airports: directory.airports.map(({ iata: _, ...airport }) => airport) };
  assert.deepEqual(networkOf(closed, catalog, { airport: 'HKG' }).legs, []);
});

test('adjacent weeks with identical service show once without merging different aircraft or mutating source dates', async () => {
  const { networkOf } = await import('../src/page/airways.ts');
  const directory: PageDirectory = JSON.parse(readFileSync(new URL('../../dist/page.json', import.meta.url), 'utf8'));
  const leg = {
    id: 'eva-air',
    region: 'tw',
    from: 'NRT',
    to: 'KHH',
    number: 'BR107',
    days: '1234567',
    departure: '12:25',
    arrival: '15:45',
    aircraftType: 'airbus-a330-300',
  };
  const rows = [
    { ...leg, start: '2026-12-07', end: '2026-12-13' },
    { ...leg, start: '2026-12-14', end: '2026-12-20' },
    { ...leg, start: '2026-12-21', end: '2026-12-27', aircraftType: 'airbus-a321' },
    { ...leg, start: '2026-12-29', end: '2026-12-31', aircraftType: 'airbus-a321' },
  ];
  const catalog: FlightCatalog = {
    notice: 'sample',
    feeds: [
      {
        source: 'tw',
        dateBasis: 'departure',
        coverage: 'partial',
        checked: '2026-12-21',
        sources: ['https://example.com/'],
        start: '2026-12-07',
        end: '2026-12-31',
        flights: rows,
      },
    ],
  };
  const result = networkOf(directory, catalog, { id: 'eva-air', flight: 'BR107' });
  assert.equal(result.pairs[0].services.length, 3);
  assert.equal(result.pairs[0].services[0].end, '2026-12-20');
  assert.equal(rows[0].end, '2026-12-13');
});

test('a marketing search retains the contributing timetable but not a disjoint season', async () => {
  const { networkOf } = await import('../src/page/airways.ts');
  const directory: PageDirectory = JSON.parse(readFileSync(new URL('../../dist/page.json', import.meta.url), 'utf8'));
  const row = {
    id: 'eva-air',
    region: 'tw',
    from: 'NRT',
    to: 'KHH',
    number: 'BR107',
    departure: '12:25',
    arrival: '15:45',
    start: '2026-12-15',
    end: '2026-12-15',
  };
  const meta = {
    dateBasis: 'departure' as const,
    checked: '2026-12-20',
    coverage: 'partial' as const,
    sources: ['https://example.org/'],
    start: '2026-12-14',
    end: '2026-12-20',
  };
  const f: FlightCatalog = {
    notice: 'example',
    feeds: [
      { ...meta, source: 'tw', flights: [{ ...row, shares: ['NH5831'] }] },
      { ...meta, source: 'tpe', flights: [{ ...row, arrivalDayOffset: 0 }] },
      { ...meta, source: 'kr', flights: [{ ...row, start: '2026-12-16', end: '2026-12-16' }] },
    ],
  };
  const network = networkOf(directory, f, { id: 'ana', flight: 'NH5831' });
  assert.deepEqual(
    network.coverage.map((r) => r.source),
    ['tw', 'tpe'],
  );
});
