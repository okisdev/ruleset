import assert from 'node:assert/strict';
import test from 'node:test';
import { placeFiles } from 'atlas-pipeline/places';
import { readHolders } from 'atlas-pipeline/holders';
import { readTable } from 'atlas-pipeline/snapshot';
import { lookupFiles } from 'atlas-pipeline/tables';
import worker from '../src/worker/index.ts';

const countries = readTable(
  '10.0.0.0,10.0.0.255,hk\n10.0.1.0,10.0.1.255,sg\n2001:db8::,2001:db8:0:ffff:ffff:ffff:ffff:ffff,jp\nffff:ffff:ffff:ffff:ffff:ffff:ffff:0,ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff,us',
);
const table = '10.0.0.128,10.0.1.127,64500,"Example, Inc."\n255.255.255.0,255.255.255.255,64501,Edge';
const services = readTable('10.0.1.0,10.0.1.0,example');
const files = lookupFiles(
  [countries, readTable(table), services],
  readHolders('64500,business,Example, Inc.\n64501,hosting,Edge\n'),
  [{ id: 'example-mobile', asns: [64500] }],
);

const table4 = JSON.stringify({
  family: 4,
  places: [
    ['hk', null, 'Central', 114.16, 22.2836],
    ['sg', '01', 'Singapore', 103.85, 1.29],
  ],
  rows: [
    ['0', null],
    ['0a', 0],
    ['0a0001c', 1],
    ['0a0002', null],
  ],
});
const table6 = JSON.stringify({
  family: 6,
  places: [['jp', '13', 'Ome', 139.27, 35.78]],
  rows: [
    ['0', null],
    ['20010db8', 0],
  ],
});
const located = new Map([
  ...files,
  ...placeFiles(`${table4}\n${table6}\n`, [
    { id: 'hk-hong-kong', region: 'hk', names: { en: 'Hong Kong' }, position: [114.1831, 22.3069] },
  ]),
]);

const assets = (entries) => ({
  async fetch(request) {
    const content = entries.get(new URL(request.url).pathname.replace('/latest/networks/', ''));
    return content === undefined ? new Response(null, { status: 404 }) : new Response(content);
  },
});
const ask = (address, { entries = files, method = 'GET' } = {}) =>
  worker.fetch(new Request(`https://atlas.harisfox.com/ip/${address}`, { method }), {
    ASSETS: assets(entries),
    LIMITER: { limit: async () => ({ success: true }) },
  });

const nothing = { country: null, asn: null, network: null, kind: null, carrier: null, service: null };
const example = { asn: 64500, network: 'Example, Inc.', kind: 'isp', carrier: 'example-mobile' };
for (const [address, answer] of Object.entries({
  '0.0.0.0': nothing,
  '10.0.0.127': { ...nothing, country: 'hk' },
  '10.0.0.128': { ...nothing, country: 'hk', ...example },
  '10.0.1.0': { country: 'sg', ...example, service: 'example' },
  '10.0.1.1': { ...nothing, country: 'sg', ...example },
  '10.0.1.128': { ...nothing, country: 'sg' },
  '10.0.2.0': nothing,
  '255.255.255.255': { ...nothing, asn: 64501, network: 'Edge', kind: 'hosting' },
  '::': nothing,
  '2001:db8::1': { ...nothing, country: 'jp' },
  '2001:db8:1::': nothing,
  'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff': { ...nothing, country: 'us' },
})) {
  test(`looks up ${address}`, async () => {
    const response = await ask(address);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
    assert.deepEqual(await response.json(), { ip: address, ...answer, place: null });
  });
}

test('an address may be encoded or written out in full', async () => {
  for (const address of ['2001%3Adb8%3A%3A1', '2001:0DB8:0:0:0:0:0:1'])
    assert.equal((await (await ask(address)).json()).ip, '2001:db8::1');
});

test('anything else is not an address', async () => {
  for (const text of ['', '1.2.3', '1.2.3.256', '01.2.3.4', '10.0.0.0/8', 'example.org', '::1%25en0', '%', '1::2::3']) {
    const response = await ask(text);
    assert.equal(response.status, 400, text);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  }
});

test('missing tables are an error and not an unknown address', async () => {
  assert.equal((await ask('10.0.0.1', { entries: new Map() })).status, 503);
  assert.equal(
    (await ask('10.0.0.1', { entries: new Map([['lookup/index.json', files.get('lookup/index.json')]]) })).status,
    503,
  );
});

test('HEAD answers without a body and other methods are refused', async () => {
  assert.equal(await (await ask('10.0.0.1', { method: 'HEAD' })).text(), '');
  assert.equal((await ask('10.0.0.1', { method: 'POST' })).status, 405);
});

test('every chunk is reached at its edges', async () => {
  const rows = Array.from({ length: 5000 }, (_, index) => ({
    family: 4,
    first: BigInt(index * 2),
    last: BigInt(index * 2),
    value: String(index),
  }));
  const entries = lookupFiles([[], rows, []], new Map(rows.map(({ value }) => [value, { name: value }])), []);
  assert.equal(JSON.parse(entries.get('lookup/index.json'))[4].length, 5);
  for (const index of [0, 999, 1000, 1001, 2000, 4999]) {
    const at = `0.0.${(index * 2) >> 8}.${(index * 2) & 255}`;
    assert.equal((await (await ask(at, { entries })).json()).asn, index, at);
  }
});

test('a place counts only in the country of the address', async () => {
  const placeOf = async (address) => (await (await ask(address, { entries: located })).json()).place;
  const central = { name: 'Central', subdivision: null, city: 'hk-hong-kong', position: [114.16, 22.2836] };
  assert.deepEqual(await placeOf('10.0.0.0'), central);
  assert.deepEqual(await placeOf('10.0.0.255'), central);
  assert.equal(await placeOf('10.0.1.0'), null, 'the table of places says hk and the address tables sg');
  assert.equal((await placeOf('10.0.1.192')).name, 'Singapore');
  assert.equal(await placeOf('10.0.2.0'), null);
  assert.deepEqual(await placeOf('2001:db8::1'), {
    name: 'Ome',
    subdivision: '13',
    city: null,
    position: [139.27, 35.78],
  });
});

test('an index and its chunks carry one version, which changes with the cuts only', () => {
  const versions = (entries) => new Set([...entries.values()].map((text) => JSON.parse(text).version));
  const rows = (value, first = 1n) => [{ family: 4, first, last: 9n, value }];
  const some = readHolders('1,isp,One\n2,,Two\n');
  const [version] = versions(files);
  assert.match(version, /^[0-9a-f]{12}$/);
  assert.equal(versions(files).size, 1);
  assert.deepEqual(
    versions(lookupFiles([[], rows('1'), []], some, [])),
    versions(lookupFiles([[], rows('2'), []], some, [])),
  );
});
