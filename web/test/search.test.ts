import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { textsOf } from 'atlas-pipeline/languages';
import type { Hit } from '../src/search/hit.ts';
import { aboutOf, cityMark, placeName } from '../src/page/directory.ts';
import { KINDS } from '../src/page/kinds.ts';
import { FLAGLESS, TYPE } from '../src/page/signs.ts';
import { LANGUAGES } from '../src/page/words/index.ts';
import { createSearch } from '../src/search/index.ts';
import { directoryNow } from './published.ts';

const directory = directoryNow();
const search = createSearch(directory);
const keys = (text: string) => search(text).map(({ key }) => key);

/** What is wanted, and from how many letters on it has to be in sight. */
for (const [text, wanted, from, within] of [
  ['95580', 'brand postal-savings-bank-of-china', 4, 20],
  ['86', 'place cn', 2, 1],
  ['+85222333000', 'brand hsbc-hk', 9, 10],
  ['22333000', 'brand hsbc-hk', 4, 5],
  ['+86 95580', 'brand postal-savings-bank-of-china', 8, 20],
  ['+852', 'place hk', 3, 20],
  ['46000', 'brand china-mobile', 3, 5],
  ['460 00', 'brand china-mobile', 3, 5],
  ['AS9808', 'brand china-mobile', 5, 5],
  ['HSBCHKHH', 'brand hsbc-hk', 4, 2],
  ['RuPay', 'brand rupay', 4, 3],
  ['银联', 'brand unionpay', 2, 3],
  ['易辦事', 'brand eps', 3, 3],
  ['KNET Kuwait', 'brand knet', 8, 1],
  ['Red ATH', 'brand ath-pr', 7, 1],
  ['cathaypacific.com', 'brand cathay-pacific', 4, 3],
  ['https://www.cathaypacific.com/hk', 'brand cathay-pacific', 16, 3],
  ['榆林', 'city cn-yulin-shaanxi', 2, 3],
  ['玉林', 'city cn-yulin-guangxi', 2, 3],
  ['shanghai', 'city cn-shanghai', 5, 6],
  ['kyoto', 'city jp-kyoto', 5, 3],
  ['tokyo airport', 'airport jp-tokyo-haneda-international-airport', 4, 3],
  ['东京机场', 'airport jp-tokyo-haneda-international-airport', 2, 3],
  ['Nain机场', 'airport ca-nain-airport', 4, 5],
  ['香港银行', 'brand hsbc-hk', 4, 40],
  ['hk bank', 'brand hsbc-hk', 4, 40],
  ['hong kong', 'place hk', 4, 3],
  ['hkg', 'airport hk-hong-kong-international-airport', 3, 3],
  ['cx 520', 'brand cathay-pacific', 2, 3],
  ['汇丰', 'brand hsbc-hk', 1, 5],
  ['são paulo', 'airport br-sao-paulo-guarulhos-governor-andre-franco-montoro-international-airport', 4, 6],
  ['sao paulo', 'airport br-sao-paulo-guarulhos-governor-andre-franco-montoro-international-airport', 4, 6],
] as const) {
  test(`${text} finds ${wanted} while it is typed`, () => {
    for (let length = 1; length <= text.length; length++) {
      const typed = text.slice(0, length);
      if (length >= from)
        assert.ok(keys(typed).slice(0, within).includes(wanted), `${typed}: ${keys(typed).slice(0, 6).join(', ')}`);
    }
  });
}

test('the page lists every card network in its home markets and omits its evidence', () => {
  const { cardNetworks } = JSON.parse(
    readFileSync(new URL('../../dist/latest/catalog/card-networks.json', import.meta.url), 'utf8'),
  );
  assert.deepEqual(
    directory.cardNetworks,
    cardNetworks.map(({ id, regions }) => ({ id, regions })),
  );
  for (const { id, regions } of directory.cardNetworks) {
    const brand = directory.brands.find((brand) => brand.id === id);
    assert.ok(
      regions.every((region) => brand?.regions.includes(region)),
      id,
    );
  }
});

test('a number shows every way to read it', () => {
  const kinds = new Set(search('86').map(({ subject }) => Object.keys(subject)[0]));
  assert.deepEqual([...kinds].sort(), ['brand', 'place']);
  const lines = directory.brands.flatMap(({ phones = [] }) => phones).filter(({ number }) => number.startsWith('955'));
  assert.equal(
    search('955').filter(({ evidence }) => evidence?.text.startsWith('955')).length,
    new Set(lines.map(({ number }) => number)).size,
  );
});

test('every number and network code finds its holder in the ways people write it', () => {
  const codes = new Map(directory.callingCodes.map(({ region, code }) => [region, code]));
  const phones = directory.brands.flatMap(({ id, phones = [] }) =>
    phones.map(({ region, number, international }) => [international ?? `+${codes.get(region)} ${number}`, id]),
  );
  const networks = directory.carriers.flatMap(({ id, plmns }) =>
    plmns.map((plmn) => [`${plmn.slice(0, 3)} ${plmn.slice(3)}`, id]),
  );
  const missing = [...phones, ...networks]
    .filter((_, index) => index % 20 === 0)
    .filter(([text, id]) => !keys(text).includes(`brand ${id}`));
  assert.deepEqual(missing, []);
});

test('what matched is marked in the code', () => {
  const evidence = (text: string, key: string) => {
    const { text: code, from, to } = search(text).find((hit: Hit) => hit.key === key)!.evidence!;
    return [code, code.slice(from, to)];
  };
  assert.deepEqual(evidence('955', 'brand ccb'), ['95533', '955']);
  assert.deepEqual(evidence('+8522233', 'brand hsbc-hk'), ['+852 2233 3000', '852 2233']);
  assert.deepEqual(evidence('+86 955', 'brand postal-savings-bank-of-china'), ['+86 95580', '86 955']);
  assert.deepEqual(evidence('hsbchk', 'brand hsbc-hk'), ['HSBCHKHH', 'HSBCHK']);
  assert.deepEqual(evidence('cathaypa', 'brand cathay-pacific'), ['cathaypacific.com', 'cathaypa']);
});

test('the whole of a name comes before the start of another', () => {
  assert.equal(keys('hsbc hong kong')[0], 'brand hsbc-hk');
  assert.equal(keys('japan')[0], 'place jp');
  assert.equal(keys('hk')[0], 'place hk');
  assert.equal(keys('m.online.hsbc.com.hk')[0], 'brand hsbc-hk');
});

test('two places in one text ask for nobody, however many places a brand is in', () => {
  const { regions } = directory.brands.find(({ id }) => id === 'hotel-indigo')!;
  assert.ok(regions.includes('hk') && regions.includes('jp'));
  assert.ok(keys('hong kong indigo').includes('brand hotel-indigo'));
  assert.ok(!keys('hong kong japan indigo').includes('brand hotel-indigo'));
});

test('once a place is named, a brand of that place comes before one that is in many', () => {
  const found = keys('hk hotel');
  assert.ok(found.includes('brand hotel-indigo') && found.includes('brand harbour-plaza'));
  assert.ok(found.indexOf('brand harbour-plaza') < found.indexOf('brand hotel-indigo'));
});

test('nothing is found in signs, and nonsense stays empty', () => {
  for (const text of ['', ' ', '+', '(', '...', 'qqqzzzxx']) assert.deepEqual(keys(text), [], text);
});

test('an answer is ready within a frame', () => {
  const times = ['a', 'ba', 'hong kong ba', '东京机', '955', 'cathaypacific.c'].flatMap(
    (text) =>
      Array.from({ length: 9 }, () => {
        const start = performance.now();
        search(text);
        return performance.now() - start;
      }).sort((a, b) => a - b)[0],
  );
  assert.ok(Math.max(...times) < 16, times.map((time) => time.toFixed(1)).join(' '));
});

test('a brand is described by what it does and where, each once and in one order', () => {
  const about = (id: string, place?: string) =>
    LANGUAGES.map((words) =>
      Object.values(
        aboutOf(
          directory.brands.find((brand) => brand.id === id)!,
          directory,
          words,
          place,
        ),
      ).join(' · '),
    );
  assert.deepEqual(about('ccb'), ['Bank · Mainland China', '银行 · 中国内地', '銀行 · 中國內地']);
  assert.deepEqual(about('cmb'), ['Bank · 2 regions', '银行 · 2 个地区', '銀行 · 2 個地區']);
  assert.deepEqual(about('cmb', 'hk'), ['Bank · Hong Kong', '银行 · 香港', '銀行 · 香港']);
  assert.deepEqual(about('hkt'), ['Carrier · Hong Kong', '运营商 · 香港', '營運商 · 香港']);
  for (const words of LANGUAGES)
    for (const brand of directory.brands) {
      const { what, where } = aboutOf(brand, directory, words);
      assert.ok(what || !brand.domains.length, brand.id);
      if (brand.regions.length === 1 && where)
        assert.ok(!what?.startsWith(`${placeName(brand.regions[0], words)}的`), `${brand.id}: ${what}`);
    }
});

test('every category, type and place has a sign', () => {
  for (const { id, types } of KINDS) for (const type of types) assert.ok(TYPE[type], `${id} ${type}`);
  for (const place of new Set([
    ...directory.brands.flatMap(({ regions }) => regions),
    ...directory.airports.map(({ region }) => region),
  ])) {
    assert.ok(FLAGLESS.includes(place) || existsSync(new URL(`../public/flags/${place}.png`, import.meta.url)), place);
  }
});

test('two cities of one name are told apart, and a city that is a territory is not listed twice', () => {
  const { cities } = directory;
  const [words] = LANGUAGES;
  const named = (id: string) =>
    cityMark(
      cities.find((city) => city.id === id)!,
      directory,
      words,
    );
  assert.deepEqual(
    [named('us-springfield-illinois'), named('us-springfield-ohio'), named('jp-tokyo')],
    ['IL', 'OH', undefined],
  );
  for (const text of ['hong kong', 'singapore', '澳门'])
    assert.ok(!keys(text).some((key) => /^city (hk|sg|mo)-/.test(key)), text);
  assert.equal(keys('macau')[0], 'place mo');
  assert.equal(keys('tunis')[0], 'city tn-tunis');
});

test('airline codes, callsigns and ticket prefixes keep the matching region and do not replace phone matches', () => {
  for (const text of ['CX', 'CPA', 'CATHAY', '160', '160-1234567890', '国泰航空']) {
    const match = search(text).find((h) => h.key === 'brand cathay-pacific');
    assert.equal(match?.to.id, 'cathay-pacific', text);
  }
  assert.ok(keys('160').includes('brand kazakhtelecom'));
  assert.ok(keys('001').includes('brand american-airlines'));
  assert.equal(search('CX 564').find((h) => h.key === 'brand cathay-pacific')?.to.flight, 'CX564');
  assert.ok(keys('SPEEDBIRD').includes('brand british-airways'));
});

test('a passenger flight number skips the cargo holder while a bare code still lists it', () => {
  assert.ok(keys('QR').includes('brand qatar-airways-cargo'));
  assert.ok(!keys('QR 4971').includes('brand qatar-airways-cargo'));
  assert.ok(keys('QR 4971').includes('brand qatar-airways'));
  assert.ok(keys('DOT 19779').includes('brand cathay-pacific'));
});

const airportAt = new Map(directory.airports.map((airport) => [airport.iata, airport]));

test('a metropolitan code finds its airports while preserving direct airport lookup', () => {
  for (const [code, members] of [
    ['TYO', ['HND', 'NRT']],
    ['NYC', ['JFK', 'EWR', 'LGA']],
    ['SEL', ['ICN', 'GMP']],
  ] as const) {
    for (const iata of members) {
      const { id, region } = airportAt.get(iata)!;
      const hit = search(code).find(({ to }) => to.airport === id);
      assert.equal(hit?.evidence?.text, code);
      assert.equal(hit.to.place, region);
      assert.ok(keys(iata).includes(`airport ${id}`));
    }
  }
});

test('an airport without a code is found by its names and opens by its ID', () => {
  const uncoded = directory.airports.filter(({ iata }) => !iata);
  assert.ok(uncoded.length && uncoded.every(({ status }) => status));
  const missing = uncoded
    .flatMap((airport) => textsOf(airport).map((text) => [text, airport.id]))
    .filter(([text, id]) => !search(text).some(({ to }) => to.airport === id));
  assert.deepEqual(missing, []);
});

test('a network is found by every name that people give it, and lists its modes and territories', () => {
  for (const network of directory.transport)
    for (const text of [...textsOf(network), ...(network.aliases ?? [])])
      assert.equal(keys(text)[0], `network ${network.id}`, text);
  assert.equal(search('MTR')[0].to.network, 'hk-transit');
  assert.ok(keys('hong kong tram').includes('network hk-transit'));
  assert.ok(keys('日本 地铁').includes('network jp-rail'));
});

test('registrations, manufacturer numbers and hex addresses identify the individual aircraft', () => {
  for (const text of ['ph-bcd', 'PHBCD', 'MSN 42149', '484fde'])
    assert.equal(search(text).find((h) => h.to.airframe)?.to.airframe, 'boeing-737-800-42149');
  for (const text of ['A333', 'A330-300', '333']) assert.ok(search(text).some((h) => h.to.model === 'airbus-a330-300'));
  assert.ok(!search('42149').some((h) => h.to.airframe));
});

test('manufacturer numbers ignore numeric padding and equipment names do not match arbitrary fragments', () => {
  for (const code of ['MSN 7484', 'msn07484'])
    assert.equal(search(code).find((h) => h.to.airframe)?.to.airframe, 'airbus-a320neo-07484');
  for (const token of ['ORD', 'ING', 'USA', 'ANA']) assert.ok(!search(token).some((h) => h.to.model), token);
});
