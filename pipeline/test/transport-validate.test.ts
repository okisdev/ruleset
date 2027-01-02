import assert from 'node:assert/strict';
import test from 'node:test';
import type { Line, Pattern } from '../src/transport/model.ts';
import type { Stored } from '../src/transport/store.ts';
import { countsOf, losses, shared, validate } from '../src/transport/validate.ts';
import { called, city, knownTo, line, place } from './transport-sample.ts';

const find = <T extends { id: string | number }>(entries: T[] | undefined, id: string) =>
  entries!.find((entry) => entry.id === id)!;
const station = (network: Stored, id: string) => find(network.places, id);
const route = (network: Stored, id: string) => find(network.lines, id);
const calls = (network: Stored, id: string) => find(network.patterns, id);
const book = (network: Stored) => network.timetables[0];
const fare = (network: Stored, id: string) => find(network.fares, id);

test('the sample has every layer and no error', () => {
  const network = city();
  assert.deepEqual(validate(network, knownTo(network)), []);
});

type Change = (network: Stored, known: ReturnType<typeof knownTo>) => void;
const refused: [what: string, message: RegExp, change: Change][] = [
  [
    'a network with Han in its English name',
    /^xx-city: the name under en is in English$/,
    (n) => (n.manifest.names.en = '样本'),
  ],
  ['a timezone that does not exist', /no valid timezone/, (n) => (n.manifest.timezone = 'Asia/Nowhere')],
  ['a network in no territory', /is in no territory/, (n) => (n.manifest.regions = [])],
  ['a source listed twice', /two sources called city/, (n) => n.manifest.sources.push({ ...n.manifest.sources[0] })],
  ['a source without terms', /no valid source map/, (n) => (n.manifest.sources[1].license = '')],
  [
    'a version of an unknown source',
    /a version of other, which is no source/,
    (n) => (n.versions.other = { version: '1' }),
  ],
  ['a digest that is none', /no valid version of city/, (n) => (n.versions.city.digest = 'abc')],
  ['a layer without terms', /no terms for its exits/, (n) => delete n.manifest.layers.exits],
  [
    'a layer under the terms of an unknown source',
    /no terms for its links/,
    (n) => (n.manifest.layers.links = 'other'),
  ],
  ['a number pattern that matches a part', /no valid pattern for numbers/, (n) => (n.manifest.numbers = 'R\\d+')],
  ['a number pattern that does not parse', /no valid pattern for numbers/, (n) => (n.manifest.numbers = '^(R$')],
  [
    'a ticket for an unknown mode',
    /a ticket for rocket, which is no mode/,
    (n) => n.manifest.supplement!.push('rocket' as never),
  ],
  [
    'a guide with a Chinese name in one script alone',
    /a guide without valid names: zh-Hans and zh-Hant come together/,
    (n) => delete n.manifest.guides![0].names['zh-Hans'],
  ],
  [
    'a guide for codes nobody has',
    /a guide for codes that no place has: lost/,
    (n) => (n.manifest.guides![0].schemes = ['lost']),
  ],
  [
    'a guide on an unsafe address',
    /no valid guide http:/,
    (n) => (n.manifest.guides![0].address['zh-Hans'] = 'http://example.com/{code}'),
  ],
  [
    'a live feed of an unknown source',
    /live boards from other, which is no source/,
    (n) => (n.manifest.live!.boards!.source = 'other'),
  ],

  ['a place listed twice', /^xx-city: park is listed twice$/, (n) => n.places.push(station(n, 'park'))],
  [
    'a place without an identity',
    /^xx-city: park is not in the identity table$/,
    (_, known) => known.identities.delete('park'),
  ],
  [
    'a place without a traditional name',
    /park: zh-Hans and zh-Hant come together/,
    (n) => delete station(n, 'park').names['zh-Hant'],
  ],
  ['a place without an English name', /park: needs an English name/, (n) => delete station(n, 'park').names.en],
  [
    'a Chinese name that repeats the English one',
    /park: leave out a Chinese name that repeats the English one/,
    (n) => (station(n, 'park').names = called('Park', 'Park').names),
  ],
  [
    'Han in the English name of a place',
    /park: the name under en is in English/,
    (n) => (station(n, 'park').names.en = '公园 Station'),
  ],
  [
    'kana in the English name of a place',
    /park: the English name is in another script: パーク/,
    (n) => (station(n, 'park').names.en = 'パーク'),
  ],
  [
    'a long vowel mark in an English name',
    /park: the English name is in another script/,
    (n) => (station(n, 'park').names.en = 'Paーk'),
  ],
  [
    'kana in the simplified name of a place',
    /park: the Chinese name is in another script: 公園の駅/,
    (n) => (station(n, 'park').names['zh-Hans'] = '公園の駅'),
  ],
  [
    'kana in the traditional name of a place',
    /park: the Chinese name is in another script/,
    (n) => (station(n, 'park').names['zh-Hant'] = '公園ヶ丘'),
  ],
  [
    'a local name of two lines',
    /park: the name under ja needs a tag of a language and one line of text/,
    (n) => (station(n, 'park').names.ja = '公園\n駅'),
  ],
  ['an unknown kind of place', /park has no kind/, (n) => (station(n, 'park').kind = 'depot' as never)],
  ['an unknown status', /park has an unknown status/, (n) => (station(n, 'park').status = 'gone' as never)],
  ['a place outside the frame', /park is outside the network/, (n) => (station(n, 'park').position = [0, 0])],
  ['an unknown city', /park is in no city called xx-town/, (n) => (station(n, 'park').city = 'xx-town')],
  [
    'an unknown subdivision',
    /park is in no subdivision called xx-99/,
    (n) => (station(n, 'park').subdivision = 'xx-99'),
  ],
  ['a ridership of zero', /park has no valid ridership/, (n) => (station(n, 'park').riders = { year: 2025, daily: 0 })],
  [
    'a code that ends before it begins',
    /park has a code that is not valid/,
    (n) => Object.assign(station(n, 'park').codes![0], { from: '2026-01-01', to: '2025-01-01' }),
  ],
  [
    'one current code for two places',
    /sign:R1 names central and park/,
    (n) => (station(n, 'park').codes![0].value = 'R1'),
  ],
  [
    'one key of a live feed for two places',
    /board:RED-CEN names central and park/,
    (n) => station(n, 'park').codes!.push({ scheme: 'board', value: 'RED-CEN' }),
  ],
  [
    'a part of an unknown place',
    /park is part of nowhere, which does not exist/,
    (n) => (station(n, 'park').parent = 'nowhere'),
  ],
  ['a place inside its own part', /museum is part of itself/, (n) => (station(n, 'museums').parent = 'museum')],
  ['labels for an unknown place', /the labels of nowhere are not valid/, (n) => (n.labels!.nowhere = { reading: 'x' })],
  [
    'a label with a code that is not valid',
    /the labels of park are not valid/,
    (n) => (n.labels!.park.codes![0].scheme = 'Sign 1'),
  ],
  [
    'a place of an unknown operator',
    /central has an unknown operator tram/,
    (n) => station(n, 'central').operators!.push('tram'),
  ],

  ['an operator that is no brand', /the operator bus is not a brand/, (_, known) => known.brands.delete('bus')],
  ['a color of an operator that is none', /the operator bus has no valid color/, (n) => (n.operators[1].color = 'red')],
  [
    'a link of an operator with a secret',
    /the operator bus has an unsafe link/,
    (n) => (n.operators[1].url = 'https://example.com/?token=1'),
  ],

  ['a line listed twice', /a line is listed twice/, (n) => n.lines.push(route(n, 'red'))],
  ['a line without an identity', /red is not in the identity table/, (_, known) => known.identities.delete('red')],
  [
    'a line with Han in its English name',
    /red: the name under en is in English/,
    (n) => (route(n, 'red').names.en = '红线'),
  ],
  ['an unknown mode', /red has no mode/, (n) => (route(n, 'red').mode = 'subway' as never)],
  ['an unknown role', /green has no role/, (n) => (route(n, 'green').role = 'route' as never)],
  ['a color of a line that is none', /red has no valid color/, (n) => (route(n, 'red').color = '#f00')],
  [
    'a code of a line that is not valid',
    /red has a code that is not valid/,
    (n) => (route(n, 'red').codes![0].value = ''),
  ],
  ['a line of an unknown operator', /red has an unknown operator tram/, (n) => (route(n, 'red').operators = ['tram'])],
  [
    'a line through an unknown station',
    /track has an unknown station nowhere/,
    (n) => route(n, 'track').places!.push('nowhere'),
  ],
  [
    'infrastructure with its stations out of order',
    /track calls out of order, \d\.\d\d times/,
    (n) => (route(n, 'track').places = ['central', 'harbour', 'park', 'airport', 'museum']),
  ],
  [
    'a corridor of something that is no service',
    /coast joins track, which is no service/,
    (n) => route(n, 'coast').over!.push('track'),
  ],
  [
    'a service over another service',
    /green runs over red, which is not infrastructure/,
    (n) => (route(n, 'green').over = ['red']),
  ],
  [
    'a service over a line it only touches',
    /green runs over track without two stations of it in a row/,
    (n) => (route(n, 'green').over = ['track']),
  ],

  [
    'track to an unknown place',
    /the track from central to nowhere is not valid/,
    (n) => (n.paths!.sections[0].to = 'nowhere'),
  ],
  [
    'track of an unknown line',
    /the track from central to park is not valid/,
    (n) => (n.paths!.sections[0].lines = ['lost']),
  ],
  ['track of one point', /the track from central to park is not valid/, (n) => (n.paths!.sections[0].path.length = 1)],
  [
    'track that leaves the frame',
    /the track from central leaves the network/,
    (n) => (n.paths!.sections[0].path[1] = [0, 0]),
  ],

  ['a pattern listed twice', /red\.1 is listed twice/, (n) => n.patterns.push(calls(n, 'red.1'))],
  ['a pattern of infrastructure', /red\.1 is no service/, (n) => calls(n, 'red.1').lines.push('track')],
  ['a pattern of one call', /green\.1 has fewer than two calls/, (n) => (calls(n, 'green.1').calls.length = 1)],
  [
    'a call at an unknown place',
    /green\.1 calls at nowhere, which does not exist/,
    (n) => calls(n, 'green.1').calls.push('nowhere'),
  ],
  [
    'two calls in a row at one place',
    /green\.1 calls at cape twice in a row/,
    (n) => calls(n, 'green.1').calls.push('cape'),
  ],
  [
    'a destination that does not exist',
    /red\.1 goes to nowhere, which does not exist/,
    (n) => (calls(n, 'red.1').bound = 'nowhere'),
  ],
  [
    'distances that go back',
    /red\.1 has distances that go back/,
    (n) => (calls(n, 'red.1').distance = [0, 2, 1, 3, 4]),
  ],
  ['a distance that is missing', /red\.1 has distances that go back/, (n) => (calls(n, 'red.1').distance!.length = 4)],
  ['track for other calls', /red\.1 has track for other calls/, (n) => n.paths!.patterns['red.1'].push(null)],
  [
    'track that ends at another call',
    /red\.1 has the track of another service at park/,
    (n) => (n.paths!.sections[1].to = 'harbour'),
  ],
  [
    'the track of another section',
    /red\.1 has the track of another service at central/,
    (n) => (n.paths!.patterns['red.1'][0] = 1),
  ],

  [
    'a timetable that repeats a common pattern',
    /regular repeats the pattern red\.1/,
    (n) => (book(n).patterns = [calls(n, 'red.1')]),
  ],
  [
    'an own pattern with an unknown call',
    /regular\/own calls at nowhere/,
    (n) => (book(n).patterns = [{ id: 'own', lines: [], calls: ['central', 'nowhere'] }]),
  ],
  ['a timetable without a source', /regular has no source/, (n) => (book(n).source = 'other')],
  ['a timetable from a day that does not exist', /regular has no valid dates/, (n) => (book(n).from = '2026-02-30')],
  ['a timetable that ends before it begins', /regular has no valid dates/, (n) => (book(n).to = '2026-12-31')],
  ['a week of six days', /regular has no valid calendar 0/, (n) => book(n).calendars[0].days.pop()],
  ['a calendar that never runs', /regular has no valid calendar 0/, (n) => book(n).calendars[0].days.fill(false)],
  [
    'a removed day that is no date',
    /regular has no valid calendar 0/,
    (n) => (book(n).calendars[0].removed = ['2027-02-30']),
  ],
  [
    'a calendar with Han in its English name',
    /the calendar 0 of regular: the name under en is in English/,
    (n) => (book(n).calendars[0].names!.en = '假日'),
  ],
  [
    'a kind of train without names',
    /the kind express of regular: needs names/,
    (n) => (book(n).trips[0][6] = 'express'),
  ],
  ['times that go back', /regular has times that go back in profile 0/, (n) => (book(n).profiles[0][3] = 100)],
  ['a time that is no number', /regular has times that go back in profile 1/, (n) => (book(n).profiles[1][2] = NaN)],
  ['two trips of one name', /regular has two trips called r1/, (n) => (book(n).trips[1][0] = 'r1')],
  ['a trip with the times of another pattern', /regular has no valid trip r1/, (n) => (book(n).trips[0][3] = 1)],
  ['a trip of an unknown pattern', /regular has no valid trip r1/, (n) => (book(n).trips[0][1] = 'red.9')],
  ['a trip on an unknown calendar', /regular has no valid trip r1/, (n) => (book(n).trips[0][2] = 9)],
  ['a trip before its service day', /regular has no valid trip r1/, (n) => (book(n).trips[0][4] = -60)],
  [
    'an interval of zero',
    /regular has no valid interval for shore\.1/,
    (n) => (book(n).headways!['shore.1'][0][3] = 0),
  ],
  [
    'an interval on an unknown calendar',
    /regular has no valid interval/,
    (n) => (book(n).headways!['shore.1'][0][0] = 9),
  ],
  [
    'an interval before the service day',
    /regular has no valid interval/,
    (n) => (book(n).headways!['shore.1'][0][1] = -60),
  ],
  [
    'an interval that ends when it begins',
    /regular has no valid interval/,
    (n) => (book(n).headways!['shore.1'][0][2] = 21_600),
  ],
  [
    'a longest interval below the shortest',
    /regular has no valid interval/,
    (n) => (book(n).headways!['shore.1'][0][4] = 200),
  ],
  [
    'an interval of an unknown pattern',
    /regular has no valid interval for shore\.9/,
    (n) => (book(n).headways!['shore.9'] = []),
  ],
  ['hours for other calls', /regular has no valid hours for shore\.1/, (n) => book(n).windows!['shore.1'][0][1].pop()],
  [
    'a last departure before the first',
    /regular has no valid hours for shore\.1/,
    (n) => (book(n).windows!['shore.1'][0][2][0] = 60),
  ],

  ['a link from a place to itself', /the link from museum to museum is not valid/, (n) => (n.links[0].to = 'museum')],
  ['a link to an unknown place', /the link from museum to nowhere is not valid/, (n) => (n.links[0].to = 'nowhere')],
  ['a link of four kilometers', /the link from museum to museum-north is not valid/, (n) => (n.links[0].metres = 4000)],
  [
    'the way back of a link that leads both ways',
    /the link from museum-north to museum is listed twice/,
    (n) => n.links.push({ from: 'museum-north', to: 'museum', kind: 'transfer', metres: 200, oneWay: true }),
  ],
  ['an exit of an unknown place', /an exit of nowhere is not valid/, (n) => (n.exits[0].place = 'nowhere')],
  ['an exit with an empty sign', /an exit of museum is not valid/, (n) => (n.exits[0].ref = '')],
  ['an exit outside the frame', /an exit of museum is not valid/, (n) => (n.exits[0].position = [0, 0])],

  ['fares without a source', /the fares rail have no source/, (n) => (fare(n, 'rail').source = 'other')],
  ['fares in another currency', /the fares rail are in another currency/, (n) => (fare(n, 'rail').currency = 'JPY')],
  [
    'fares from a day that does not exist',
    /the fares rail have no valid date/,
    (n) => (fare(n, 'rail').from = '2027-13-01'),
  ],
  [
    'a price for another number of products',
    /the fares rail have a rate that is not valid/,
    (n) => fare(n, 'rail').rates![0].pop(),
  ],
  ['a price below zero', /the fares coast have a rate that is not valid/, (n) => (fare(n, 'coast').flat = [-1])],
  [
    'a boarding without a whole price',
    /the fares bus have a rate that is not valid/,
    (n) => (fare(n, 'bus').boarding!.shore = [3.3]),
  ],
  ['a pair without a rate', /the fares rail have a pair without a rate/, (n) => (fare(n, 'rail').pairs!['1:2'] = 9)],
  ['a pair of one zone', /the fares rail have a pair that is not valid/, (n) => (fare(n, 'rail').pairs!['1'] = 0)],
  [
    'a zone for an unknown place',
    /the fares rail have a zone for an unknown place/,
    (n) => (fare(n, 'rail').zones!.nowhere = '1'),
  ],
  [
    'zones that no price begins at',
    /the fares rail have no zone with a price/,
    (n) => (fare(n, 'rail').zones = { airport: '3' }),
  ],
  ['fares of an unknown line', /the fares rail have an unknown line/, (n) => (fare(n, 'rail').lines = ['lost'])],
  [
    'fares of an unknown operator',
    /the fares coast have an unknown operator/,
    (n) => (fare(n, 'coast').operators = ['tram']),
  ],

  ['a floor plan without floors', /the floor plan of museum is not valid/, (n) => (n.plans!.museum.floors = [])],
  ['indoor paths without a plan', /the indoor paths of park are not valid/, (n) => (n.graphs!.park = n.graphs!.museum)],
  ['an indoor path to nowhere', /the indoor paths of museum are not valid/, (n) => (n.graphs!.museum.links[0][1] = 2)],
  [
    'an indoor path without a length',
    /the indoor paths of museum are not valid/,
    (n) => (n.graphs!.museum.links[0][2] = 0),
  ],
  ['a gate that is no node', /the indoor paths of museum are not valid/, (n) => (n.graphs!.museum.gates = [5])],
  [
    'a facility of an unknown kind',
    /the facilities of museum are not valid/,
    (n) => (n.facilities!.places.museum[0][0] = 'pool'),
  ],
  [
    'passengers of an unknown place',
    /the passengers of nowhere are not valid/,
    (n) => (n.demand!.places.nowhere = n.demand!.places.central),
  ],
  ['fewer passengers than none', /the passengers of central are not valid/, (n) => (n.demand!.places.central[3] = -1)],
  [
    'a day of passengers with 24 numbers',
    /the passengers of central are not valid/,
    (n) => (n.demand!.places.central.length = 24),
  ],
];
for (const [what, message, change] of refused)
  test(`${what} is refused`, () => {
    const network = city();
    const known = knownTo(network);
    change(network, known);
    const errors = validate(network, known);
    assert.ok(
      errors.some((error) => message.test(error)),
      errors.join('\n') || 'no error',
    );
  });

test('a price of zero is refused, because it would read as a free ride', () => {
  const network = city();
  fare(network, 'rail').rates![0][0] = 0;
  assert.match(validate(network, knownTo(network)).join('\n'), /the fares rail have a rate that is not valid/);
});

test('a name of a pattern keeps to the scripts of its language like every other name', () => {
  const network = city();
  calls(network, 'green.1').names!.en = '海岸站';
  assert.match(
    validate(network, knownTo(network)).join('\n'),
    /green\.1: the English name is in another script: 海岸站/,
  );
});

test('a pattern may have no more than a name in the language of the place', () => {
  const network = city();
  calls(network, 'green.1').names = { ja: '海岸線' };
  assert.deepEqual(validate(network, knownTo(network)), []);
});

test('a name of a spot keeps to them as well', () => {
  const network = city();
  network.spots![0].names['zh-Hans'] = '车辆段 ديپو';
  assert.match(validate(network, knownTo(network)).join('\n'), /9: the Chinese name is in another script: 车辆段/);
});

test('what people keep by hand about a line is checked', () => {
  const network = city();
  const [red] = network.patterns;
  const good = { forward: [{ number: 'R1', days: [1, 7] }], back: [{ number: '1632' }], from: '2026-07-01' };
  Object.assign(route(network, 'red'), { sources: ['https://example.com/'], checked: '2026-12-30' });
  red.trains = good;
  assert.deepEqual(validate(network, knownTo(network)), []);

  const wrong: [what: string, change: (line: Line, pattern: Pattern) => void][] = [
    ['a source without https', (line) => (line.sources = ['http://example.com/'])],
    ['no source', (line) => (line.sources = [])],
    ['a check on a day that does not exist', (line) => (line.checked = '2026-02-30')],
    ['a timetable from a day that does not exist', (_, { trains }) => (trains!.from = '2026-02-30')],
    ['trains of no direction', (_, pattern) => (pattern.trains = { from: '2026-07-01' })],
    ['a direction without trains', (_, { trains }) => (trains!.forward = [])],
    ['a number that is none', (_, { trains }) => (trains!.forward = [{ number: 'x' }])],
    ['a number in both directions', (_, { trains }) => (trains!.forward = [{ number: '1632' }])],
    ['an eighth day', (_, { trains }) => (trains!.forward = [{ number: '1', days: [8] }])],
    ['a day twice', (_, { trains }) => (trains!.forward = [{ number: '1', days: [1, 1] }])],
  ];
  const accepted = wrong.flatMap(([what, change]) => {
    const copy = structuredClone({ line: route(network, 'red'), pattern: red });
    change(copy.line, copy.pattern);
    const changed = {
      ...network,
      lines: network.lines.map((line) => (line.id === 'red' ? copy.line : line)),
      patterns: [copy.pattern, ...network.patterns.slice(1)],
    };
    return validate(changed, knownTo(changed)).length ? [] : [what];
  });
  assert.deepEqual(accepted, []);
});

test('a former code can belong to another place now', () => {
  const network = city();
  station(network, 'park').codes!.push({ scheme: 'sign', value: 'R1', to: '2026-01-01' });
  assert.deepEqual(validate(network, knownTo(network)), []);
});

test('a place of the directory or of another network needs no identity of its own', () => {
  const network = city();
  const known = knownTo(network);
  known.identities.delete('park');
  known.places.add('park');
  assert.deepEqual(validate(network, known), []);
});

test('values at their limits are valid', () => {
  const network = city();
  const [table] = network.timetables;
  station(network, 'park').codes!.push(
    { scheme: 'track', value: '1', from: '2020-01-01' },
    { scheme: 'track', value: '2', from: '2020-01-01', to: '2020-01-01' },
  );
  network.timetables.push({
    ...table,
    id: 'day',
    from: '2027-01-01',
    to: '2027-01-01',
    calendars: [{ days: Array.from({ length: 7 }, () => true), from: '2027-01-01', to: '2027-01-01' }],
    profiles: [[0, 0, 0, 0]],
    trips: [
      ['', 'hop', 0, 0, 0],
      ['', 'hop', 0, 0, 172_800],
    ],
    patterns: [{ id: 'hop', lines: [], calls: ['central', 'park'] }],
    headways: { hop: [[0, 0, 60, 60, 60]] },
    windows: {
      hop: [[0, [0, null], [0, null]]],
    },
  });
  network.patterns.push({ id: 'green.2', lines: ['green'], calls: ['airport', 'cape', 'beach'] });
  network.links.push(
    { from: 'hill', to: 'lake', kind: 'walk', metres: 3000, seconds: 1 },
    { from: 'hill', to: 'gate', kind: 'walk', metres: 0 },
  );
  network.exits.push({ place: 'park', position: [113.9, 22.2] });
  assert.deepEqual(validate(network, knownTo(network)), []);
});

test('a network needs terms for the layers it has and for no others', () => {
  const { manifest, lines, ...rest } = city();
  const { services: _, patterns: __, links: ___, ...layers } = manifest.layers;
  const network: Stored = {
    ...rest,
    manifest: { ...manifest, layers },
    lines: lines.filter(({ role }) => role === 'infrastructure'),
    patterns: [],
    timetables: [],
    paths: undefined,
    links: [],
    fares: [],
  };
  assert.deepEqual(validate(network, knownTo(network)), []);
  delete layers.infrastructure;
  assert.deepEqual(validate(network, knownTo(network)), ['xx-city: has no terms for its infrastructure']);
});

test('a list that no vehicle ran has to follow the track', () => {
  const zigzag = ['cape', 'central', 'beach', 'park', 'airport'];
  const network = city();
  network.patterns.push({ id: 'green.2', lines: ['green'], calls: zigzag });
  assert.match(validate(network, knownTo(network)).join('\n'), /^xx-city: green\.2 calls out of order, \d\.\d\d times/);
  const { profiles, trips } = book(network);
  trips.push(['g2', 'green.2', 0, profiles.push([0, 0, 60, 60, 120, 120, 180, 180, 240, 240]) - 1, 0]);
  assert.deepEqual(validate(network, knownTo(network)), []);
});

test('a service shares a line by calls in a row and not by the number of them', () => {
  const under = ['a', 'b', 'c', 'd'];
  assert.equal(shared(['a', 'b', 'x', 'c'], under), 2);
  assert.equal(shared(['a', 'x', 'b', 'y', 'c'], under), 1);
  assert.equal(shared(['d', 'c', 'b'], under), 3);
  assert.equal(shared(['x', 'y'], under), 0);

  const network = city();
  network.places.push(place('detour', 1, 1), place('bypass', 2, 1));
  network.lines.push(line('blue', { operators: ['metro'], over: ['track'] }));
  network.patterns.push({ id: 'blue.1', lines: ['blue'], calls: ['central', 'detour', 'museum', 'bypass', 'airport'] });
  assert.deepEqual(
    validate(network, knownTo(network)).filter((error) => /runs over/.test(error)),
    ['xx-city: blue runs over track without two stations of it in a row'],
  );
});

test('counts name what a network has and leave out what it has not', () => {
  const network = city();
  assert.deepEqual(countsOf(network), {
    places: 12,
    operators: 2,
    infrastructure: 1,
    services: 3,
    patterns: 3,
    trips: 3,
    sections: 2,
    tracks: 1,
    links: 2,
    exits: 1,
    fares: 4,
    plans: 1,
    riders: 1,
    demand: 1,
    graphs: 1,
    facilities: 1,
    spots: 1,
    labels: 1,
  });
  delete network.demand;
  network.exits = [];
  assert.ok(!('demand' in countsOf(network)) && !('exits' in countsOf(network)));
});

test('a release may lose three in a hundred and no more', () => {
  assert.deepEqual(losses({ places: 1000, trips: 100 }, { places: 970, trips: 97 }), []);
  assert.deepEqual(losses({ places: 1000, trips: 100 }, { places: 969, trips: 200 }), ['places fell from 1000 to 969']);
  assert.deepEqual(losses({ plans: 10 }, { plans: 9 }), []);
  assert.deepEqual(losses({ plans: 30 }, { fares: 5 }), ['plans fell from 30 to 0']);
});

test('a layer that is gone is a loss, however small it was', () => {
  assert.deepEqual(losses({ fares: 1 }, {}), ['fares fell from 1 to 0']);
});
