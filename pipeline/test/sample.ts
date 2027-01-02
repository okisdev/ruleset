import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadSource } from '../src/load.ts';
import { noticeOf } from '../src/subjects/bics.ts';

/** Every file of a data folder by its path. Text and buffers are written as they are, anything else as JSON. */
export type Files = Record<string, any>;

export const empty = (): Files => ({
  'owners.json': {},
  'types.json': [],
  'trades.json': {},
  'territories.json': {},
  'banks.json': {},
  'card-networks.json': {},
  'icons/shared.json': {},
  'icons/sources.json': {},
  'sources.json': [],
  'aircraft-types.json': {
    notice: 'Sample',
    aircraftTypes: [
      {
        id: 'sample-plane',
        name: 'Sample Plane',
        manufacturer: 'Sample',
        icao: 'SAMP',
        iata: ['321'],
        checked: '2026-12-15',
        sources: ['https://example.com/'],
      },
    ],
  },
  'travel/airframes.json': [],
  'travel/fleets.json': [],
  'travel/models.json': [],
  'travel/metros.json': [],
  'travel/terminals.json': [],
  'travel/airport-stations.json': [],
  'travel/facilities.json': [],
  'travel/airline-services.json': [],
  'code-history.json': { airports: [], airlines: [] },
  'routing/lists.json': [],
  'routing/protected.json': [],
});

export function load(files: Files) {
  const directory = mkdtempSync(join(tmpdir(), 'atlas-'));
  try {
    for (const folder of [
      'brands',
      'phones',
      'carriers',
      'airlines',
      'airports',
      'cities',
      'stations',
      'icons',
      'generated/bics',
      'generated/flights',
      'generated/networks/countries',
      'generated/networks/services',
      'routing/services',
    ])
      mkdirSync(join(directory, folder), { recursive: true });
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(directory, path)), { recursive: true });
      writeFileSync(
        join(directory, path),
        typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content),
      );
    }
    return loadSource(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function pngOf(side: number) {
  const png = Buffer.alloc(24);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(png);
  png.writeUInt32BE(side, 16);
  png.writeUInt32BE(side, 20);
  return png;
}

const evidence = { sources: ['https://example.com/'], checked: '2026-12-27' };
export const phone = (number: string, rest = {}) => ({
  number,
  use: ['support'],
  source: 'https://example.com/',
  checked: '2026-12-22',
  ...rest,
});
export const airline = (rest = {}) => ({ iata: ['ZZ'], ...evidence, ...rest });
export const carrier = (rest = {}) => ({ access: ['mobile'], ...evidence, ...rest });

const brand = (type: string, name: string, zh = name, zhHant = zh) => ({
  name,
  zh,
  zhHant,
  category: 'lifestyle',
  type,
});

/** A small data folder with something of every kind, which loads without an error. */
export const sample = (): Files => ({
  ...empty(),
  'types.json': ['shop', 'telecom', 'airline', 'airport', 'bank', 'payment', 'app'].map((id) => ({
    id,
    name: id,
    zh: id,
    zhHant: id,
  })),
  'owners.json': { uber: { name: 'Uber', zh: '优步', zhHant: '優步' } },
  'trades.json': { 家具: 'Furniture' },
  'brands/ikea.json': {
    ...brand('shop', 'IKEA', '宜家'),
    about: '瑞典的家具',
    domains: ['ikea.example'],
    regions: ['se'],
  },
  'brands/muji.json': brand('shop', 'MUJI', '无印良品', '無印良品'),
  'brands/luckin.json': { ...brand('shop', 'Luckin Coffee', '瑞幸咖啡'), aliases: ['luckin'] },
  'brands/apple.json': { ...brand('shop', 'Apple', '苹果', '蘋果'), domains: ['apple.example'] },
  'brands/keeta.json': brand('app', 'Keeta'),
  'brands/uber.json': { ...brand('app', 'Uber'), owner: 'uber', statements: ['^UBER(?! eats)'] },
  'brands/uber-eats.json': { ...brand('app', 'Uber Eats'), owner: 'uber' },
  'brands/smartone.json': brand('telecom', 'SmarTone'),
  'brands/csl.json': brand('telecom', 'csl'),
  'brands/hkbn.json': brand('telecom', 'HKBN'),
  'brands/china-mobile.json': brand('telecom', 'China Mobile'),
  'brands/cathay-pacific.json': brand('airline', 'Cathay Pacific'),
  'brands/hk-express.json': brand('airline', 'HK Express'),
  'brands/hkia.json': brand('airport', 'Hong Kong Airport'),
  'brands/icbc.json': brand('bank', 'ICBC', '工商银行', '工商銀行'),
  'brands/unionpay.json': brand('payment', 'UnionPay', '银联', '銀聯'),
  'brands/hsbc-hk.json': { ...brand('bank', 'HSBC Hong Kong', '汇丰香港', '滙豐香港'), domains: ['hsbc.example'] },
  'phones/cn.json': { icbc: [phone('95588')], apple: [phone('4006668800')] },
  'phones/hk.json': { 'hsbc-hk': [phone('22333000')] },
  'carriers/cn.json': { 'china-mobile': carrier({ plmns: ['46000'], asns: [9808] }) },
  'carriers/hk.json': {
    smartone: carrier({ plmns: ['45406'] }),
    csl: carrier({ plmns: ['45400'] }),
    hkbn: carrier({ virtual: true, hosts: ['csl'] }),
  },
  'airlines/hk.json': {
    'cathay-pacific': airline({ iata: ['CX'], icao: ['CPA'] }),
    'hk-express': airline({ iata: ['UO'], icao: ['HKE'] }),
  },
  'territories.json': {
    hk: { currencies: ['HKD'], emergency: [{ number: '999' }], plugs: ['G'], voltage: 220, drives: 'left' },
  },
  'cities/hk.json': {
    'hong-kong': { name: 'Hong Kong', zh: '香港', zhHant: '香港', position: [114.1831, 22.3069], wikidata: 'Q8646' },
  },
  'stations/hk.json': {
    adm: {
      code: 'ADM',
      type: 'metro',
      name: 'Admiralty Station',
      zh: '金钟站',
      zhHant: '金鐘站',
      city: 'hk-hong-kong',
      position: [114.1646, 22.2789],
    },
  },
  'airports/hk.json': {
    'hong-kong-airport': {
      iata: 'HKG',
      icao: 'VHHH',
      timezone: 'Asia/Hong_Kong',
      type: 'hub',
      name: 'Hong Kong Airport',
      zh: '香港机场',
      zhHant: '香港機場',
      city: 'hk-hong-kong',
      position: [113.9145, 22.3089],
      brand: 'hkia',
    },
  },
  'generated/bics.json': { date: '2026-12-25', notice: noticeOf('2026-12-25') },
  'generated/bics/hk.json': { HSBCHKHH: { name: 'HSBC', lei: '2HI3YI5320L3RW6NJ957' } },
  'banks.json': { 'hsbc-hk': { bics: ['HSBCHKHH'] } },
  'card-networks.json': { unionpay: { regions: ['cn'], ...evidence } },
  'routing/lists.json': [{ path: 'Bank.list', title: 'Banks', kind: 'region', subcategory: 'bank', header: [] }],
  'routing/services/hsbc-hk.json': { subcategory: 'bank', region: 'hk', routes: ['DOMAIN-SUFFIX,hsbc.example'] },
  'icons/icbc.svg': '<svg viewBox="0 0 1 1"/>',
  'icons/keeta.png': pngOf(128),
  'icons/sources.json': { keeta: 'https://example.com/' },
});
