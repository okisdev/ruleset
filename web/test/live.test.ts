import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Names, PageDirectory } from 'atlas-pipeline/formats';
import { readAddress, readSpans } from '../src/lookup/address.ts';
import { holderAt } from '../src/lookup/tables.ts';
import { type Hit, START, WHOLE } from '../src/search/hit.ts';
import { ranked } from '../src/search/index.ts';
import { organizationHits } from '../src/search/organizations.ts';
import { type Live, liveReader } from '../src/search/live.ts';
import { stationHits } from '../src/search/stations.ts';

const published = new URL('../../dist/latest/', import.meta.url);
const json = (path: string) => JSON.parse(readFileSync(new URL(path, published), 'utf8'));
const directory: PageDirectory = JSON.parse(readFileSync(new URL('../page.json', published), 'utf8'));
const asked: string[] = [];
const { universities } = json('catalog/universities/names.json');
const { hospitals } = json('catalog/hospitals/names.json');
const files = {
  readTable: async (name: string) => {
    asked.push(name);
    return json(`networks/lookup/${name}.json`);
  },
  readNumberTable: async (name: string) => json(`numbers/${name}.json`),
  organizationNames: async (kind: string) => {
    asked.push(kind);
    return kind === 'hospitals' ? hospitals : universities;
  },
  stationNames: async (shard: string) => {
    asked.push(`stations ${shard}`);
    return json(`catalog/stations/names/${shard}.json`).stations;
  },
  institutionsAt: async (place: string) => json(`catalog/bics/${place}.json`).bics,
  transportNames: async (shard: string) => {
    asked.push(`transport ${shard}`);
    return json(`catalog/transport/names/${shard}.json`);
  },
  tripHits: async (network: string) => {
    asked.push(`trips ${network}`);
    return [];
  },
};
const live = liveReader(directory, files);
const found = async (text: string): Promise<Live | undefined> => live(text)?.();
const keys = async (text: string) => ranked((await found(text)) as Hit[]).map(({ key }) => key);

test('every letter of an address has an answer once it is one', async () => {
  for (const address of ['203.198.7.66', '8.8.8.8', '2001:db8:1:2:3:4:5:6', '2404:6800:4005::200e', '240e:1::1']) {
    const from = address.search(/[.:]/) + 1;
    for (let length = from; length <= address.length; length++)
      assert.ok(live(address.slice(0, length)), address.slice(0, length));
  }
});

test('an unfinished address lists its networks, the largest first', async () => {
  const hits = (await found('203.198')) as Exclude<Live, 'wide'>;
  assert.deepEqual(
    hits.slice(0, 2).map(({ subject }) => ('holder' in subject ? subject.holder.network : undefined)),
    ['HKT Limited', 'PCCW IMS Ltd (PCCW Business Internet Access)'],
  );
  assert.deepEqual(
    hits.map(({ to }) => to.ip).filter((ip) => !ip?.startsWith('203.198.')),
    [],
  );
  assert.equal(await found('2001:'), 'wide');
});

test('an address that nobody announces still has a row', async () => {
  assert.deepEqual(await keys('10.'), ['ip 10.0.0.0']);
  assert.deepEqual(await keys('192.168.'), ['ip 192.168.0.0']);
});

test('a network is listed once, however many places it is in', async () => {
  for (const text of ['17.', '8.8']) {
    const names = ((await found(text)) as Exclude<Live, 'wide'>).map(({ subject }) =>
      'holder' in subject ? `${subject.holder.asn} ${subject.holder.service}` : '',
    );
    assert.equal(new Set(names).size, names.length, text);
  }
});

test('a whole address names itself, its brand and its place', async () => {
  assert.deepEqual(await keys('203.198.7.66'), ['ip 203.198.7.66', 'brand hkt', 'place hk']);
  assert.deepEqual(await keys('[2001:db8::1]'), ['ip 2001:db8::1']);
});

test('every network of a span is held by who the lookup names', async () => {
  for (const text of ['203.198', '17.', '2404:6800:']) {
    for (const { subject } of (await found(text)) as Exclude<Live, 'wide'>) {
      assert.ok('holder' in subject);
      assert.deepEqual(await holderAt(readAddress(subject.address)!, files.readTable), subject.holder, subject.address);
    }
  }
});

test('a span asks for few files', async () => {
  asked.length = 0;
  await found('203.198.7');
  assert.ok(asked.length <= 3, asked.join(' '));
});

test('an unfinished part counts as it stands, and then not at all', () => {
  const ranges = (text: string) => readSpans(text).map(({ first, last }) => [first, last]);
  assert.deepEqual(ranges('10.'), [['0a000000', '0affffff']]);
  assert.deepEqual(ranges('10.2'), [
    ['0a020000', '0a02ffff'],
    ['0a000000', '0affffff'],
  ]);
  assert.deepEqual(ranges('10.0.200'), [
    ['0a00c800', '0a00c8ff'],
    ['0a000000', '0a00ffff'],
  ]);
  assert.deepEqual(
    ranges('2001:db8:').map(([first]) => first.slice(0, 10)),
    ['20010db800'],
  );
  for (const text of ['10', '10.256', '300.1', '1.2.3.4.', 'a.b', 'abcde:', '10.1.1.1.1', '.1', '1..2'])
    assert.deepEqual(readSpans(text), [], text);
});

test('what is listed starts with what was typed', async () => {
  for (const text of ['8.8', '203.198.7', '1.1.', '2404:6800:']) {
    for (const { to } of (await found(text)) as Exclude<Live, 'wide'>)
      assert.ok(to.ip!.startsWith(text.replace(/[.:]$/, '')), `${text} ${to.ip}`);
  }
});

test('a SWIFT code is looked up from its place on, without the ones of brands', async () => {
  assert.deepEqual(
    (await keys('BKCH')).filter((key) => key.startsWith('bic')),
    [],
  );
  const hits = (await found('BKCHHK')) as Exclude<Live, 'wide'>;
  assert.ok(hits.every(({ to }) => to.bic?.startsWith('BKCHHK')));
  assert.ok(!(await keys('HSBCHKHH')).includes('bic HSBCHKHH'));
});

test('a phone number tells where it was given out and to whom, in every way people write it', async () => {
  for (const text of ['+86 130 1668 1234', '0086 13016681234', '13016681234']) {
    const [hit] = (await found(text)) as Hit[];
    assert.equal(hit.key, 'number 8613016681234', text);
    assert.ok('number' in hit.subject);
    assert.equal(hit.subject.origin.place?.city, 'cn-shantou');
    assert.equal(hit.subject.origin.carrier?.brand, 'china-unicom');
  }
  assert.deepEqual(await keys('13016681234'), ['number 8613016681234', 'number 13016681234']);
});

test('an unfinished number has an answer from its first digits on, and a short code asks for none', async () => {
  const typed = '+8613016681234';
  for (let length = 7; length <= typed.length; length++)
    assert.equal((await keys(typed.slice(0, length))).length, 1, typed.slice(0, length));
  for (const text of ['95580', '10086', '46000', '454 00', '+86'])
    assert.ok(!(await keys(text)).some((key) => key.startsWith('number ')), text);
});

test('a university is found by its name, its short name, its Chinese name and its domain', async () => {
  for (const [text, id] of [
    ['keio', '02kn6nx58'],
    ['庆应义塾', '02kn6nx58'],
    ['澳門大學', '01r4q9n85'],
    ['ethz', '05a28rw58'],
    ['university of macau', '01r4q9n85'],
    ['um.edu.mo', '01r4q9n85'],
    ['www.lib.um.edu.mo', '01r4q9n85'],
    ['tokyo university', '057zh3y96'],
  ])
    assert.ok((await keys(text)).slice(0, 3).includes(`universities ${id}`), text);
});

test('a hospital is found next to the universities', async () => {
  for (const text of ['queen mary hospital', '瑪麗醫院', '玛丽医院'])
    assert.ok(
      ((await found(text)) as Hit[]).slice(0, 4).some(({ to }) => to.hospital && to.place === 'hk'),
      text,
    );
});

test('a university that is a brand stands in the list once', async () => {
  assert.ok(!(await keys('university of hong kong')).includes('universities 02zhqgq86'));
});

test('a letter or two do not load the names of every university, and an address never does', async () => {
  for (const text of ['ab', '清', '8.8.8.8', '10.', '2001:db8::1', '955']) {
    asked.length = 0;
    await live(text)?.();
    assert.ok(!asked.includes('universities') && !asked.includes('hospitals'), text);
  }
});

test('an address and a phone number ask no network, and only what looks like a train number asks for trains', async () => {
  const networks = async (text: string) => {
    asked.length = 0;
    await live(text)?.();
    return asked.filter((name) => /^(transport|trips) /.test(name));
  };
  for (const text of ['8.8.8.8', '203.198', '2001:db8::1', '+86 130 1668 1234', 'station'])
    assert.deepEqual(await networks(text), [], text);
  assert.equal((await networks('83139')).length, 1);
  assert.deepEqual((await networks('G1')).slice(1), ['trips cn-rail']);
});

test('a file that fails leaves the hits of the others, and no answer at all is an error', async () => {
  const down = async () => Promise.reject(new Error('down'));
  const partly = liveReader(directory, { ...files, transportNames: down, organizationNames: down });
  const hits = (await partly('金鐘')?.()) as Hit[];
  assert.equal(hits[0].key, 'station hk-adm');
  const none = liveReader(directory, { ...files, transportNames: down, organizationNames: down, stationNames: down });
  await assert.rejects(none('金鐘')!(), /Search unavailable/);
});

test('the names of every university are read within two frames', () => {
  organizationHits('universities', universities, 'warm');
  /* The best of several runs, because other tests share the machine. */
  const times = ['uni', 'university of', 'tokyo university', '大学', 'um.edu.mo'].map((text) =>
    Math.min(
      ...Array.from({ length: 5 }, () => {
        const start = performance.now();
        organizationHits('universities', universities, text);
        return performance.now() - start;
      }),
    ),
  );
  assert.ok(Math.max(...times) < 32, times.map((time) => time.toFixed(1)).join(' '));
});

test('a station is named whole with or without the word for a station, and not by the start of its name', () => {
  const station = { id: 'x', region: 'hk', type: 'railway', rank: 0 } as const;
  const fit = (names: Names, text: string) => stationHits([{ ...station, names }], text)[0]?.fit;
  for (const text of ['villa', 'Villa Station', 'station of villa'])
    assert.equal(fit({ en: 'Villa Station' }, text), WHOLE, text);
  assert.equal(fit({ 'zh-Hans': '中环站' }, '中环'), WHOLE);
  assert.equal(fit({ en: 'Villa' }, 'vil'), START);
});

test('a station is found by its name in every language, its code and its territory', async () => {
  for (const [text, id] of [
    ['北京南站', 'cn-vnp'],
    ['vnp', 'cn-vnp'],
    ['金鐘', 'hk-adm'],
    ['admiralty station', 'hk-adm'],
    ['서울역', 'kr-q20415'],
    ['首尔站', 'kr-q20415'],
    ['busan station korea', 'kr-q53118'],
    ['台北車站', 'tw-q700588'],
    ['station of berlin hauptbahnhof', 'de-q1097'],
    ['gare de lyon', 'fr-q614049'],
  ])
    assert.ok((await keys(text)).slice(0, 3).includes(`station ${id}`), `${text}: ${(await keys(text)).join(', ')}`);
  const stations = async (text: string) => (await keys(text)).filter((key) => key.startsWith('station '));
  assert.equal((await stations('京南'))[0], 'station cn-vnp');
  assert.deepEqual(await stations('station'), []);
});
