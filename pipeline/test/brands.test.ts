import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { callerNumbers, spaced } from '../src/directory/phones.ts';
import type { Brand, CardNetwork, Owner } from '../src/formats.ts';
import { loadSource } from '../src/load.ts';
import { data as source } from '../src/paths.ts';
import { buildArtifacts } from '../src/publish/artifacts.ts';
import { isWhite, needsPlate } from '../src/publish/plates.ts';

let files;
before(() => {
  files = buildArtifacts(loadSource(source));
});

test('the service catalog keeps its shape and lists only services with a domain', () => {
  const { owners, services } = JSON.parse(files.get('catalog/services.json'));
  const keys = new Set(['id', 'names', 'icon', 'owner', 'category', 'subcategory', 'region', 'domains']);
  for (const service of services) {
    assert.ok(service.domains.length, service.id);
    for (const name of Object.keys(service)) assert.ok(keys.has(name), `${service.id} ${name}`);
  }
  assert.ok(!services.some(({ id }) => id === 'wechat-pay-hk'));
  for (const { id, icon } of [...owners, ...services]) if (icon !== undefined) assert.ok(files.has(icon), id);
  assert.equal(services.find(({ id }) => id === 'icbc-asia').icon, 'icons/icbc.svg');
});

test('the brand directory joins every facet by id', () => {
  const { brands, types } = JSON.parse(files.get('catalog/brands.json'));
  const icbc = brands.find(({ id }) => id === 'icbc-asia');
  assert.equal(icbc.type, 'bank');
  assert.equal(icbc.owner, 'icbc');
  assert.equal(icbc.icon, 'icons/icbc.svg');
  assert.equal(icbc.phones[0].number, '21895588');
  assert.deepEqual(brands.find(({ id }) => id === 'wechat-pay-hk').domains, []);
  const known = new Set(types.map(({ id }) => id));
  for (const { id, type, icon } of brands) {
    if (type !== undefined) assert.ok(known.has(type), id);
    if (icon !== undefined) assert.ok(files.has(icon), id);
  }
});

test('card networks keep their brands, evidence and home markets', () => {
  const { cardNetworks }: { cardNetworks: CardNetwork[] } = JSON.parse(files.get('catalog/card-networks.json'));
  const { brands, owners }: { brands: Brand[]; owners: Owner[] } = JSON.parse(files.get('catalog/brands.json'));
  const byId = new Map(brands.map((brand) => [brand.id, brand]));
  const networks = new Map(cardNetworks.map((network) => [network.id, network.regions]));
  assert.equal(networks.size, cardNetworks.length);
  for (const { id, sources, checked } of cardNetworks) {
    assert.ok(byId.has(id) && sources.length && checked, id);
    if (owners.some((owner) => owner.id === id)) assert.equal(byId.get(id)?.owner, id);
  }
  for (const id of ['visa', 'mastercard', 'unionpay', 'american-express', 'jcb', 'discover', 'diners-club'])
    assert.ok(networks.has(id), id);
  assert.equal(byId.get('american-express')?.type, 'bank');
  assert.deepEqual(networks.get('unionpay'), ['cn']);
  assert.deepEqual(networks.get('jetco'), ['hk', 'mo']);
  assert.deepEqual(networks.get('gim-uemoa'), ['bf', 'bj', 'ci', 'gw', 'ml', 'ne', 'sn', 'tg']);
  for (const id of ['alipay', 'icbc', 'china-unionpay-merchant-services']) assert.ok(!networks.has(id), id);
});

test('every brand, owner and type has an English name, and a Chinese one of its own in both scripts or in none', () => {
  const { brands, owners, types } = JSON.parse(files.get('catalog/brands.json'));
  for (const { id, names } of [...brands, ...owners, ...types]) {
    const { en, 'zh-Hans': simplified, 'zh-Hant': traditional } = names;
    assert.ok(en, id);
    assert.doesNotMatch(en, /\p{Script=Han}/u, id);
    assert.equal(Boolean(simplified), Boolean(traditional), id);
    assert.ok(simplified !== en || traditional !== en, id);
  }
  const namesOf = (brand: string) => brands.find(({ id }) => id === brand).names;
  assert.deepEqual(namesOf('hsbc-hk'), { en: 'HSBC Hong Kong', 'zh-Hans': '汇丰香港', 'zh-Hant': '滙豐香港' });
  assert.deepEqual(namesOf('viu'), { en: 'Viu' });
});

test('a brand borrows an icon only when the shared list says so', () => {
  const { brands } = JSON.parse(files.get('catalog/brands.json'));
  const shared = JSON.parse(readFileSync(join(source, 'icons/shared.json'), 'utf8'));
  const owns = ({ id, icon }) => [`${id}.svg`, `${id}.mono.svg`, `${id}.png`].includes(icon.slice('icons/'.length));
  const borrowed = brands.filter((brand) => brand.icon && !owns(brand)).map(({ id }) => id);
  assert.ok(borrowed.includes('alipay-hk'));
  assert.deepEqual(
    borrowed.filter((id) => !shared[id]),
    [],
  );
});

test('a png icon is published byte for byte', () => {
  const { brands } = JSON.parse(files.get('catalog/brands.json'));
  const { icon } = brands.find(({ id }) => id === 'keeta');
  assert.equal(icon, 'icons/keeta.png');
  assert.deepEqual(files.get(icon), readFileSync(join(source, icon)));
});

test('a statement line leads to one brand', () => {
  const { brands } = JSON.parse(files.get('catalog/brands.json'));
  const read = (line) =>
    brands
      .filter(({ statements = [] }) => statements.some((pattern) => new RegExp(pattern, 'iu').test(line)))
      .map(({ id }) => id);
  assert.deepEqual(read('Kangaroo Limited'), ['keeta']);
  assert.deepEqual(read('UBER *EATS'), ['uber-eats']);
  assert.deepEqual(read('uber *trip'), ['uber']);
  assert.deepEqual(read('APPLE.COM/BILL'), ['app-store']);
  assert.deepEqual(read('美团App麦当劳麦乐送'), ['meituan']);
  assert.deepEqual(read('Kangaroo Cafe'), []);
  assert.deepEqual(read("WATSON'S HONG KONG"), ['watsons']);
  assert.deepEqual(read('屈臣氏(中国)'), ['watsons']);
  assert.deepEqual(read('屈臣氏蒸馏水'), ['watsons-water']);
  assert.deepEqual(read('THE DAIRY FARM MANNINGS'), ['mannings']);
  assert.deepEqual(read('万宁市人民医院'), []);
  assert.deepEqual(read('京东养车'), ['jd-auto']);
  assert.deepEqual(read('深圳湾万象城'), ['mixc']);
  assert.deepEqual(read('深圳湾万象城停车场'), []);
  assert.deepEqual(read('大悦城停车场'), []);
  assert.deepEqual(read('HONEYWELL INTERNATIONAL'), ['honeywell']);
  assert.deepEqual(read('上海丽晶酒店'), ['regent']);
  assert.deepEqual(read('JW MARRIOTT HOTEL'), ['jw-marriott']);
  assert.deepEqual(read('北京喜来登大酒店停车场'), []);
  assert.deepEqual(read('美团App喜来登'), ['meituan']);
  assert.deepEqual(read('京东大药房'), ['jd-health']);
  assert.deepEqual(read('清华大学出版社'), []);
  assert.deepEqual(read('HENNESSY ROAD CAFE'), []);
  assert.deepEqual(read('上海半岛酒店'), ['peninsula']);
  for (const line of ['阳光假日酒店', '丽笙美容美发', '奔驰加盟店', '茅台镇酒业'])
    assert.deepEqual(read(line), [], line);
});

test('mainland numbers are dialled both ways and Hong Kong numbers only in full', () => {
  assert.deepEqual(callerNumbers({ region: 'cn', number: '95588' }), ['95588', '+8695588']);
  assert.deepEqual(callerNumbers({ region: 'cn', number: '02153395288' }), ['02153395288', '+862153395288']);
  assert.deepEqual(callerNumbers({ region: 'hk', number: '22333000' }), ['+85222333000']);
});

test('other numbers lose their trunk prefix abroad and short codes stay as they are', () => {
  assert.deepEqual(callerNumbers({ region: 'de', number: '08003301000' }), ['+498003301000']);
  assert.deepEqual(callerNumbers({ region: 'us', number: '8009220204' }), ['+18009220204']);
  for (const number of ['1033', '1833123']) assert.deepEqual(callerNumbers({ region: 'hk', number }), [number]);
});

test('a number is published with its calling code unless it only works at home', () => {
  const { brands } = JSON.parse(files.get('catalog/brands.json'));
  const { callingCodes } = JSON.parse(files.get('catalog/calling-codes.json'));
  const codes = new Map<string, string>(callingCodes.map(({ region, code }) => [region, code]));
  const phones = brands.flatMap(({ phones = [] }) => phones);
  for (const { region, number, international } of phones) {
    if (international) assert.ok(international.startsWith(`+${codes.get(region)}`), `${region} ${number}`);
    else assert.ok(number.length < 7 || (region === 'hk' && /^1\d{6}$/.test(number)), `${region} ${number}`);
    if (international) assert.equal(spaced(international).replace(/[^+\d]/g, ''), international);
  }
  assert.equal(phones.find(({ region, number }) => region === 'cn' && number === '95588').international, '+8695588');
  assert.equal(spaced('+85222333000'), '+852 2233 3000');
  assert.equal(spaced('+8695588'), '+86 95588');
});

test('every territory has one calling code and shared ones start with the territory they are named after', () => {
  const { callingCodes } = JSON.parse(files.get('catalog/calling-codes.json'));
  assert.equal(new Set(callingCodes.map(({ region }) => region)).size, callingCodes.length);
  assert.ok(callingCodes.length > 240);
  for (const { region, code } of callingCodes)
    assert.ok(/^[a-z]{2}$/.test(region) && /^[1-9]\d{0,2}$/.test(code), region);
  const of = (region) => callingCodes.find((entry) => entry.region === region);
  assert.deepEqual([of('hk').code, of('mo').code, of('tw').code, of('pn').code], ['852', '853', '886', '64']);
  assert.deepEqual(of('jm').areas, ['658', '876']);
  assert.deepEqual(of('do').areas, ['809', '829', '849']);
  for (const [code, region] of [
    ['1', 'us'],
    ['7', 'ru'],
    ['44', 'gb'],
    ['39', 'it'],
  ]) {
    assert.deepEqual(
      callingCodes.find((entry) => entry.code === code),
      { region, code, areas: [] },
    );
  }
});

test('carriers of one region may share a short code', () => {
  const { brands } = JSON.parse(files.get('catalog/brands.json'));
  const answering = brands.filter(({ phones = [] }) =>
    phones.some(({ region, number }) => region === 'us' && number === '611'),
  );
  assert.ok(answering.length > 1);
});

test('a brand with numbers only abroad has no contact card', () => {
  const { brands } = JSON.parse(files.get('catalog/brands.json'));
  const { cards } = JSON.parse(files.get('contacts/cards.json'));
  for (const { id, phones = [] } of brands) {
    assert.equal(
      Object.hasOwn(cards, id),
      phones.some(({ region }) => ['cn', 'hk'].includes(region)),
      id,
    );
  }
});

test('contact cards are folded, unique and the same in every book', () => {
  const { books, cards } = JSON.parse(files.get('contacts/cards.json'));
  assert.deepEqual(Object.keys(books), ['all', 'cn', 'hk']);
  assert.deepEqual(books.all.ids, Object.keys(cards));
  for (const [name, { ids }] of Object.entries<{ ids: string[] }>(books))
    assert.equal(files.get(`contacts/${name}.vcf`), ids.map((id) => cards[id].card).join(''));
  for (const [id, { card }] of Object.entries<{ card: string }>(cards)) {
    assert.ok(card.includes(`\r\nUID:ruleset-${id}\r\n`), id);
    for (const line of card.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, id);
  }
  assert.ok(books.cn.ids.includes('cmb') && books.hk.ids.includes('cmb'));
});

test('a network code leads to one carrier and a virtual operator to its host', () => {
  const { carriers } = JSON.parse(files.get('catalog/carriers.json'));
  const { brands } = JSON.parse(files.get('catalog/brands.json'));
  const operator = (plmn) => carriers.filter(({ plmns }) => plmns.includes(plmn)).map(({ id }) => id);
  assert.deepEqual(operator('46000'), ['china-mobile']);
  assert.deepEqual(operator('45406'), ['smartone']);
  assert.deepEqual(
    carriers.filter(({ asns }) => asns.includes(9808)).map(({ id }) => id),
    ['china-mobile'],
  );
  const known = new Set(brands.map(({ id }) => id));
  for (const { id, region, access, plmns, asns } of carriers) {
    assert.ok(known.has(id), id);
    assert.ok(region === null || /^[a-z]{2}$/.test(region), id);
    assert.ok(access.length && Array.isArray(plmns) && Array.isArray(asns), id);
  }
});

test('a flight code leads to the airline and its territory', () => {
  const { airlines } = JSON.parse(files.get('catalog/airlines.json'));
  const holders = (kind, code) =>
    airlines.filter((airline) => airline[kind].includes(code)).map(({ id, region }) => `${region} ${id}`);
  assert.deepEqual(holders('iata', 'CX'), ['hk cathay-pacific']);
  assert.deepEqual(holders('icao', 'AIQ'), ['th airasia']);
  for (const { id, region, iata, icao } of airlines)
    assert.ok(/^[a-z]{2}$/.test(region) && iata.length + icao.length > 0, id);
});

test('an airport code leads to one airport with a position', () => {
  const { airports } = JSON.parse(files.get('catalog/airports.json'));
  const { brands } = JSON.parse(files.get('catalog/brands.json'));
  const hongKong = airports.find(({ iata }) => iata === 'HKG');
  assert.deepEqual(
    [hongKong.icao, hongKong.region, hongKong.names['zh-Hans'], hongKong.names['zh-Hant'], hongKong.brand],
    ['VHHH', 'hk', '香港国际机场', '香港國際機場', 'hkia'],
  );
  assert.equal(hongKong.id, 'hk-hong-kong-international-airport');
  assert.equal(new Set(airports.map(({ id }) => id)).size, airports.length);
  for (const kind of ['iata', 'icao']) {
    const codes = airports.flatMap((airport) => airport[kind] ?? []);
    assert.equal(new Set(codes).size, codes.length, kind);
  }
  assert.deepEqual(
    airports.filter(({ iata, status }) => !iata && !status),
    [],
  );
  const linked = new Set(airports.map(({ brand }) => brand));
  for (const id of ['hkia', 'bcia', 'haneda']) assert.ok(linked.has(id) && brands.some((brand) => brand.id === id), id);
});

test('a SWIFT code leads to one institution and keeps the notice of its table', () => {
  const { notice, bics } = JSON.parse(files.get('catalog/bics/hk.json'));
  assert.match(notice, /^SWIFT © and database rights [A-Z][a-z]+ 20\d\d\. All rights reserved\./);
  assert.equal(new Set(bics.map(({ bic }) => bic)).size, bics.length);
  const hangSeng = bics.find(({ bic }) => bic === 'HASEHKHH');
  assert.deepEqual(hangSeng.names, { en: 'HANG SENG BANK LIMITED', 'zh-Hant': '恒生銀行有限公司' });
  assert.deepEqual(hangSeng.local, ['zh-Hant', 'en']);
});

test('a bank has its SWIFT codes by territory', () => {
  const { notice, banks } = JSON.parse(files.get('catalog/banks.json'));
  assert.match(notice, /^SWIFT ©/);
  const holders = (bic) => banks.filter(({ bics }) => bics.includes(bic)).map(({ id, region }) => `${region} ${id}`);
  assert.deepEqual(holders('HSBCHKHH'), ['hk hsbc-hk']);
  assert.deepEqual(holders('WFBIUS6S'), ['us wells-fargo']);
  assert.deepEqual(
    banks.filter(({ id }) => id === 'ing').map(({ region }) => region),
    ['nl', 'de', 'be'],
  );
});

test('every brand has a type, so it is listed under a category', () => {
  const { brands } = loadSource(source).directory;
  assert.deepEqual(
    brands.filter(({ type }) => !type).map(({ id }) => id),
    [],
  );
});

test('every icon can be seen on a light page', () => {
  const colored = [...files].filter(([path]) => /^icons\/.*(?<!\.mono)\.(svg|png)$/.test(path));
  assert.deepEqual(
    colored.filter(([, content]) => isWhite(content)).map(([path]) => path),
    [],
  );
});

test('the soft edges of a thin icon count as the color they are drawn in', () => {
  const ring = (color) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="20" fill="none" stroke="${color}" stroke-width="1.6"/></svg>`;
  assert.deepEqual([isWhite(ring('#fff')), needsPlate(ring('#fff'))], [true, false]);
  assert.deepEqual([isWhite(ring('#111')), needsPlate(ring('#111'))], [false, true]);
  assert.deepEqual([isWhite(ring('#777')), needsPlate(ring('#777'))], [false, false]);
});

test('published flight snapshots preserve attribution, date semantics and valid type links', () => {
  const read = (file) => JSON.parse(files.get('catalog/' + file + '.json'));
  const aircraft = read('aircraft-types'),
    current = read('flights'),
    history = read('flights/history');
  const ids = new Set(aircraft.aircraftTypes.map((a) => a.id));
  assert.match(aircraft.notice, /CC BY-SA/);
  assert.match(read('airports').notice, /MIT License/);
  assert.ok(
    read('airports').airports.every((a) => a.timezone && new Intl.DateTimeFormat('en', { timeZone: a.timezone })),
  );
  assert.ok(read('airports').codeConflicts.some((entry) => entry.code === 'HKG'));
  assert.ok(read('airlines').codeConflicts.some((entry) => entry.code === 'TR'));
  for (const feed of current.feeds) {
    assert.ok(feed.sources.length && feed.sources.every((url) => current.notice.includes(url)));
    assert.equal(feed.dateBasis, feed.source === 'hk' ? 'airport' : feed.source === 'us' ? 'month' : 'departure');
    for (const row of feed.flights) if (row.aircraftType) assert.ok(ids.has(row.aircraftType));
  }
  assert.ok(history.snapshots.length >= 3);
  for (const snapshot of history.snapshots) {
    const entry = JSON.parse(files.get(snapshot.file));
    assert.equal(entry.notice, history.notice);
    assert.equal(entry.feeds.length, 1);
    const { flights, ...info } = entry.feeds[0];
    assert.deepEqual({ ...info, file: snapshot.file, total: flights.length }, snapshot);
  }
});

test('airline marks used by the catalog resolve to square artwork', () => {
  const { brands } = JSON.parse(files.get('catalog/brands.json'));
  const { airlines } = JSON.parse(files.get('catalog/airlines.json'));
  for (const code of ['FM', 'OQ', 'Y8', 'SC', 'GJ', 'QW']) {
    const airline = airlines.find((a) => a.iata.includes(code));
    const image = files.get(brands.find((b) => b.id === airline.id).icon);
    assert.equal(image.readUInt32BE(16), image.readUInt32BE(20), code);
    assert.ok(image.readUInt32BE(16) >= 144, code);
  }
});
