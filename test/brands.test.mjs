import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { callerNumbers } from '../src/facets/phones.mjs';
import { loadSource } from '../src/load.mjs';
import { buildArtifacts } from '../src/manifest.mjs';

const source = fileURLToPath(new URL('../source', import.meta.url));
let files;
before(() => { files = buildArtifacts(loadSource(source)); });

const copies = [];
after(() => copies.forEach((directory) => rmSync(directory, { recursive: true, force: true })));

function broken(path, change) {
  const directory = mkdtempSync(join(tmpdir(), 'brands-'));
  copies.push(directory);
  cpSync(source, directory, { recursive: true });
  const file = join(directory, path);
  if (path.endsWith('.json')) {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    change(value);
    writeFileSync(file, JSON.stringify(value));
  } else writeFileSync(file, change);
  return () => loadSource(directory);
}
function pngOf(side) {
  const png = Buffer.alloc(24);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(png);
  png.writeUInt32BE(side, 16);
  png.writeUInt32BE(side, 20);
  return png;
}
const phone = (number, rest = {}) => ({ number, use: ['support'], source: 'https://example.com/', checked: '2026-12-22', ...rest });

test('the service catalog keeps its shape and lists only services with a domain', () => {
  const { owners, services } = JSON.parse(files.get('catalog/services.json'));
  const keys = new Set(['id', 'name', 'zh', 'icon', 'owner', 'category', 'subcategory', 'region', 'domains']);
  for (const service of services) {
    assert.ok(service.domains.length, service.id);
    for (const name of Object.keys(service)) assert.ok(keys.has(name), `${service.id} ${name}`);
  }
  assert.ok(!services.some(({ id }) => id === 'wechat-pay-hk'));
  for (const { id, icon } of [...owners, ...services]) if (icon !== undefined) assert.ok(files.has(icon), id);
  assert.equal(services.find(({ id }) => id === 'icbc-asia').icon, 'icons/icbc.svg');
  assert.equal(services.find(({ id }) => id === 'gmail').icon, undefined);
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

test('every brand, owner and type has a name in each language', () => {
  const { brands, owners, types } = JSON.parse(files.get('catalog/brands.json'));
  for (const { id, name, zh, zhHant } of [...brands, ...owners, ...types]) {
    assert.ok(name && zh && zhHant, id);
    assert.doesNotMatch(name, /\p{Script=Han}/u, id);
  }
  const { name, zh, zhHant } = brands.find(({ id }) => id === 'hsbc-hk');
  assert.deepEqual([name, zh, zhHant], ['HSBC Hong Kong', '汇丰香港', '滙豐香港']);
});

test('a brand never borrows the icon of its owner', () => {
  const { brands } = JSON.parse(files.get('catalog/brands.json'));
  assert.equal(brands.find(({ id }) => id === 'apple-notarization').icon, undefined);
});

test('a png icon is published byte for byte', () => {
  const { brands } = JSON.parse(files.get('catalog/brands.json'));
  const { icon } = brands.find(({ id }) => id === 'keeta');
  assert.equal(icon, 'icons/keeta.png');
  assert.deepEqual(files.get(icon), readFileSync(join(source, icon)));
});

test('a statement line leads to one brand', () => {
  const { brands } = JSON.parse(files.get('catalog/brands.json'));
  const read = (line) => brands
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
  for (const line of ['阳光假日酒店', '丽笙美容美发', '奔驰加盟店', '茅台镇酒业']) assert.deepEqual(read(line), [], line);
});

test('mainland numbers are dialled both ways and Hong Kong numbers only in full', () => {
  assert.deepEqual(callerNumbers({ region: 'cn', number: '95588' }), ['95588', '+8695588']);
  assert.deepEqual(callerNumbers({ region: 'cn', number: '02153395288' }), ['02153395288', '+862153395288']);
  assert.deepEqual(callerNumbers({ region: 'hk', number: '22333000' }), ['+85222333000']);
});

test('contact cards are folded, unique and the same in every book', () => {
  const { books, cards } = JSON.parse(files.get('contacts/cards.json'));
  assert.deepEqual(Object.keys(books), ['all', 'cn', 'hk']);
  assert.deepEqual(books.all.ids, Object.keys(cards));
  for (const [name, { ids }] of Object.entries(books)) assert.equal(files.get(`contacts/${name}.vcf`), ids.map((id) => cards[id].card).join(''));
  for (const [id, { card }] of Object.entries(cards)) {
    assert.ok(card.includes(`\r\nUID:ruleset-${id}\r\n`), id);
    for (const line of card.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, id);
  }
  assert.ok(books.cn.ids.includes('cmb') && books.hk.ids.includes('cmb'));
});

for (const [name, path, change, message] of [
  ['an unknown id', 'phones/cn.json', (value) => { value.nobody = [phone('95001')]; }, /no service is called nobody/],
  ['a number of two brands', 'phones/cn.json', (value) => { value.apple.push(phone('95588')); }, /95588 already belongs to/],
  ['a malformed number', 'phones/hk.json', (value) => { value['hsbc-hk'].push(phone('+85222333001')); }, /not a national number/],
  ['a number without a source', 'phones/cn.json', (value) => { value.apple.push(phone('95001', { source: undefined })); }, /needs an https source/],
  ['an impossible date', 'phones/cn.json', (value) => { value.apple.push(phone('95001', { checked: '2026-02-30' })); }, /needs the date/],
  ['an unknown merchant type', 'merchants.json', (value) => { value.brands.ikea.type = 'castle'; }, /unknown type castle/],
  ['a missing Traditional Chinese name', 'services/shopping.json', (value) => { delete value.services[0].zhHant; }, /zhHant are each required/],
  ['a Chinese word in the English name', 'services/shopping.json', (value) => { value.services[0].name = 'IKEA 宜家'; }, /name is in English/],
  ['an alias that repeats a name', 'merchants.json', (value) => { value.brands.muji.aliases = ['無印良品']; }, /already its name/],
  ['an alias of two brands', 'merchants.json', (value) => { value.brands.ikea.aliases = ['luckin']; }, /luckin already belongs to|already belongs to ikea/],
  ['a scripted icon', 'icons/icbc.svg', '<svg viewBox="0 0 1 1"><script>1</script></svg>', /not allowed/],
  ['an icon that loads a file', 'icons/icbc.svg', '<svg viewBox="0 0 1 1"><use href="https://example.com/a.svg#a"/></svg>', /not allowed/],
  ['a png that is something else', 'icons/keeta.png', '<svg/>', /must be a png/],
  ['an oversized png', 'icons/keeta.png', pngOf(512), /at most 256 pixels/],
  ['a png without a source', 'icons/sources.json', (value) => { delete value.keeta; }, /keeta needs an https source/],
  ['a source of no png', 'icons/sources.json', (value) => { value.icbc = 'https://example.com/'; }, /icbc has no png/],
  ['statements of an unknown id', 'statements.json', (value) => { value.nobody = ['^NOBODY']; }, /no service is called nobody/],
  ['a broken pattern', 'statements.json', (value) => { value.ikea = ['^IKEA(']; }, /not a regular expression/],
  ['a pattern that matches anything', 'statements.json', (value) => { value.ikea = ['IKEA|']; }, /matches anything/],
  ['a pattern that takes the name of another brand', 'statements.json', (value) => { value.uber = ['^UBER']; }, /a name of uber-eats/],
  ['a service nothing identifies', 'services/lifestyle.json', (value) => { value.services.push({ id: 'nobody', name: 'Nobody', zh: 'Nobody', zhHant: 'Nobody', category: 'lifestyle' }); }, /nobody: needs a domain/],
]) {
  test(`rejects ${name}`, () => assert.throws(broken(path, change), message));
}
