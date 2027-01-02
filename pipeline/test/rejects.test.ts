import assert from 'node:assert/strict';
import test from 'node:test';
import { airline, carrier, load, phone, pngOf, sample } from './sample.ts';

test('the sample loads', () => {
  const { directory, subjects, routing } = load(sample());
  assert.equal(directory.brands.length, 17);
  assert.deepEqual(
    routing.lists.map(({ path }) => path),
    ['Bank/HK.list'],
  );
  for (const [name, entries] of Object.entries(subjects)) assert.ok(entries.length, name);
});

for (const [name, path, change, message] of [
  [
    'an unknown id',
    'phones/cn.json',
    (value) => {
      value.nobody = [phone('95001')];
    },
    /no brand is called nobody/,
  ],
  [
    'a number of two brands',
    'phones/cn.json',
    (value) => {
      value.apple.push(phone('95588'));
    },
    /95588 already belongs to/,
  ],
  [
    'a malformed number',
    'phones/hk.json',
    (value) => {
      value['hsbc-hk'].push(phone('+85222333001'));
    },
    /not a national number/,
  ],
  [
    'a number written in the international form',
    'phones/hk.json',
    (value) => {
      value['hsbc-hk'].push(phone('85222333001'));
    },
    /not a national number/,
  ],
  [
    'a number without a source',
    'phones/cn.json',
    (value) => {
      value.apple.push(phone('95001', { source: undefined }));
    },
    /needs an https source/,
  ],
  [
    'an impossible date',
    'phones/cn.json',
    (value) => {
      value.apple.push(phone('95001', { checked: '2026-02-30' }));
    },
    /needs the date/,
  ],
  [
    'an unknown merchant type',
    'brands/ikea.json',
    (value) => {
      value.type = 'castle';
    },
    /unknown type castle/,
  ],
  [
    'a missing Traditional Chinese name',
    'brands/ikea.json',
    (value) => {
      delete value.names['zh-Hant'];
    },
    /zh-Hans and zh-Hant come together/,
  ],
  [
    'a Chinese word in the English name',
    'brands/ikea.json',
    (value) => {
      value.names.en = 'IKEA 宜家';
    },
    /the name under en is in English/,
  ],
  [
    'a Chinese name that repeats the English one',
    'brands/ikea.json',
    (value) => {
      Object.assign(value.names, { 'zh-Hans': 'IKEA', 'zh-Hant': 'IKEA' });
    },
    /leave out a Chinese name that repeats the English one/,
  ],
  [
    'a brand without names',
    'brands/ikea.json',
    (value) => {
      value.names = {};
    },
    /needs names/,
  ],
  [
    'an alias that repeats a name',
    'brands/muji.json',
    (value) => {
      value.aliases = ['無印良品'];
    },
    /already its name/,
  ],
  [
    'an alias of two brands',
    'brands/ikea.json',
    (value) => {
      value.aliases = ['luckin'];
    },
    /luckin already belongs to|already belongs to ikea/,
  ],
  ['a scripted icon', 'icons/icbc.svg', '<svg viewBox="0 0 1 1"><script>1</script></svg>', /not allowed/],
  [
    'an icon that loads a file',
    'icons/icbc.svg',
    '<svg viewBox="0 0 1 1"><use href="https://example.com/a.svg#a"/></svg>',
    /not allowed/,
  ],
  ['a png that is something else', 'icons/keeta.png', '<svg/>', /must be a png/],
  ['an oversized png', 'icons/keeta.png', pngOf(513), /at most 512 pixels/],
  [
    'a png without a source',
    'icons/sources.json',
    (value) => {
      delete value.keeta;
    },
    /keeta needs an https source/,
  ],
  [
    'a source of no png',
    'icons/sources.json',
    (value) => {
      value.icbc = 'https://example.com/';
    },
    /icbc has no png/,
  ],
  [
    'a broken pattern',
    'brands/ikea.json',
    (value) => {
      value.statements = ['^IKEA('];
    },
    /not a regular expression/,
  ],
  [
    'a pattern that matches anything',
    'brands/ikea.json',
    (value) => {
      value.statements = ['IKEA|'];
    },
    /matches anything/,
  ],
  [
    'a pattern that takes the name of another brand',
    'brands/uber.json',
    (value) => {
      value.statements = ['^UBER'];
    },
    /a name of uber-eats/,
  ],
  [
    'a carrier of an unknown id',
    'carriers/hk.json',
    (value) => {
      value.nobody = carrier();
    },
    /no brand is called nobody/,
  ],
  [
    'a carrier that is no telecom brand',
    'carriers/hk.json',
    (value) => {
      value.ikea = carrier();
    },
    /ikea: needs the type telecom/,
  ],
  [
    'a network code of two carriers',
    'carriers/hk.json',
    (value) => {
      value.hkbn.plmns = ['45406'];
    },
    /PLMN 45406 already belongs to/,
  ],
  [
    'an AS number of two carriers',
    'carriers/hk.json',
    (value) => {
      value.smartone.asns = [9808];
    },
    /AS9808 already belongs to/,
  ],
  [
    'a network code written as a number',
    'carriers/hk.json',
    (value) => {
      value.smartone.plmns = [45406];
    },
    /plmns must be distinct strings/,
  ],
  [
    'a network code of another territory',
    'carriers/hk.json',
    (value) => {
      value.smartone.plmns = ['46099'];
    },
    /46099 has a country code of another territory/,
  ],
  [
    'hosts of a network operator',
    'carriers/hk.json',
    (value) => {
      value.smartone.hosts = ['csl'];
    },
    /only a virtual operator has hosts/,
  ],
  [
    'a host without a network',
    'carriers/hk.json',
    (value) => {
      value.hkbn = carrier({ virtual: true, hosts: ['ikea'] });
    },
    /ikea runs no network there/,
  ],
  [
    'a carrier without a source',
    'carriers/hk.json',
    (value) => {
      delete value.smartone.sources;
    },
    /needs https sources/,
  ],
  [
    'an airline of another type',
    'airlines/hk.json',
    (value) => {
      value.ikea = airline();
    },
    /ikea: needs the type airline/,
  ],
  [
    'an airline without a code',
    'airlines/hk.json',
    (value) => {
      value['hk-express'] = airline({ iata: undefined });
    },
    /needs a code/,
  ],
  [
    'a flight code of digits',
    'airlines/hk.json',
    (value) => {
      value['hk-express'].iata = ['99'];
    },
    /codes of two characters/,
  ],
  [
    'an ICAO code of two airlines',
    'airlines/hk.json',
    (value) => {
      value['hk-express'].icao = ['CPA'];
    },
    /CPA already belongs to/,
  ],
  [
    'an airport of a brand that runs none',
    'airports/hk.json',
    (value) => {
      value['hong-kong-airport'].brand = 'ikea';
    },
    /ikea: needs the type airport/,
  ],
  [
    'an airport code of two airports',
    'airports/hk.json',
    (value) => {
      value['kai-tak-airport'] = value['hong-kong-airport'];
    },
    /HKG already belongs to hk-hong-kong-airport/,
  ],
  [
    'an open airport without a code',
    'airports/hk.json',
    (value) => {
      delete value['hong-kong-airport'].iata;
    },
    /an airport with scheduled flights has an IATA code/,
  ],
  [
    'an airport under its code instead of its name',
    'airports/hk.json',
    (value) => {
      value.HKG = { ...value['hong-kong-airport'], iata: 'HHP', icao: 'VHSS' };
    },
    /the key is the English name in lowercase with hyphens/,
  ],
  [
    'an unknown status of an airport',
    'airports/hk.json',
    (value) => {
      value['hong-kong-airport'].status = 'open';
    },
    /status is one of planned, construction, closed, or left out/,
  ],
  [
    'an airport at an impossible place',
    'airports/hk.json',
    (value) => {
      value['hong-kong-airport'].position = [22.3, 113.9];
    },
    /position is a longitude and a latitude/,
  ],
  [
    'an airport without a city',
    'airports/hk.json',
    (value) => {
      delete value['hong-kong-airport'].city;
    },
    /city: must be an object/,
  ],
  [
    'a SWIFT code of another territory',
    'generated/bics/hk.json',
    (value) => {
      value.BKCHCNBJ = value.HSBCHKHH;
    },
    /is not a code of hk/,
  ],
  [
    'a SWIFT table without its notice',
    'generated/bics.json',
    (value) => {
      delete value.notice;
    },
    /needs the notice of its table/,
  ],
  [
    'a source without a license',
    'sources.json',
    (value) => {
      value.push({ name: 'Example', url: 'https://example.com/', use: 'Names.', reads: [] });
    },
    /name, license and use are each required/,
  ],
  [
    'a SWIFT code without an LEI',
    'generated/bics/hk.json',
    (value) => {
      delete value.HSBCHKHH.lei;
    },
    /is not an LEI/,
  ],
  [
    'a card network without a brand',
    'card-networks.json',
    (value) => ({ nobody: value.unionpay }),
    /no brand is called nobody/,
  ],
  [
    'a shop passed off as a card network',
    'card-networks.json',
    (value) => ({ ikea: value.unionpay }),
    /needs the type payment or bank/,
  ],
  [
    'a card network without home markets',
    'card-networks.json',
    (value) => ({ unionpay: { ...value.unionpay, regions: [] } }),
    /distinct territory codes/,
  ],
  [
    'a card network with an invalid source',
    'card-networks.json',
    (value) => ({ unionpay: { ...value.unionpay, sources: ['http://example.com'] } }),
    /needs https sources/,
  ],
  [
    'a card network with an impossible date',
    'card-networks.json',
    (value) => ({ unionpay: { ...value.unionpay, checked: '2026-02-29' } }),
    /needs the date it was checked/,
  ],
  [
    'a SWIFT code of an unknown id',
    'banks.json',
    (value) => {
      value.nobody = { bics: ['HSBCHKHH'] };
    },
    /no brand is called nobody/,
  ],
  [
    'a SWIFT code outside the table without a source',
    'banks.json',
    (value) => {
      value['hsbc-hk'].bics = ['ZZZZHKHH'];
    },
    /ZZZZHKHH is not in data\/generated\/bics/,
  ],
  [
    'a SWIFT code with a branch',
    'banks.json',
    (value) => {
      value['hsbc-hk'].bics = ['HSBCHKHHXXX'];
    },
    /codes of eight characters/,
  ],
  [
    'a brand nothing identifies',
    'brands/nobody.json',
    () => ({ names: { en: 'Nobody' }, category: 'lifestyle' }),
    /nobody: needs a domain/,
  ],
  ['a file that is not named after an id', 'brands/No Body.json', () => ({}), /must be named <id>.json/],
  [
    'an unknown field',
    'brands/ikea.json',
    (value) => {
      value.name = 'IKEA';
    },
    /unknown key name/,
  ],
  [
    'an unknown category',
    'brands/ikea.json',
    (value) => {
      value.category = 'castle';
    },
    /unknown category castle/,
  ],
  [
    'an unknown owner',
    'brands/ikea.json',
    (value) => {
      value.owner = 'nobody';
    },
    /unknown owner nobody/,
  ],
  [
    'an owner of one brand',
    'brands/uber-eats.json',
    (value) => {
      delete value.owner;
    },
    /owner uber: groups two or more brands/,
  ],
  [
    'a domain of two brands',
    'brands/ikea.json',
    (value) => {
      value.domains = ['apple.example'];
    },
    /apple.example already belongs to|already belongs to ikea/,
  ],
  [
    'a region that is no territory',
    'brands/ikea.json',
    (value) => {
      value.regions = ['eu'];
    },
    /regions must be distinct territory codes/,
  ],
  [
    'a description that is a name',
    'brands/ikea.json',
    (value) => {
      value.about = '宜家';
    },
    /says what it does, not its name/,
  ],
  [
    'a description without its English',
    'brands/ikea.json',
    (value) => {
      value.about = '瑞典的城堡';
    },
    /has no English for 城堡/,
  ],
  [
    'the English of no description',
    'trades.json',
    (value) => {
      value.城堡 = 'Castles';
    },
    /no brand is described as 城堡/,
  ],
  ['a route of an unknown id', 'routing/services/nobody.json', () => ({ lists: {} }), /no brand is called nobody/],
  [
    'a routed domain that the brand does not claim',
    'routing/services/hsbc-hk.json',
    (value) => {
      value.routes.push('DOMAIN,login.other.example');
    },
    /add login.other.example to the domains/,
  ],
] as [string, string, unknown, RegExp][]) {
  test(`rejects ${name}`, () => {
    const files = sample();
    if (typeof change === 'function') files[path] = change(files[path]) ?? files[path];
    else files[path] = change;
    assert.throws(() => load(files), message);
  });
}
