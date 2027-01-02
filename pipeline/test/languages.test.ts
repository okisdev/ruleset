import assert from 'node:assert/strict';
import test from 'node:test';
import type { Named } from '../src/formats.ts';
import { languageFor, signOf, signsOf, textIn, textsOf, titleOf } from '../src/languages.ts';
import { calledIn, languageOf, namesOf } from '../src/spelling.ts';

const tokyo: Named = {
  names: { en: 'Tokyo', 'zh-Hans': '东京', 'zh-Hant': '東京', ja: '東京', ko: '도쿄' },
  local: ['ja'],
};
const umeda: Named = { names: { en: 'Umeda', ja: '梅田' }, local: ['ja'] };
const nippori: Named = { names: { en: 'Nippori', ja: 'にっぽり' }, local: ['ja'] };
const central: Named = {
  names: { en: 'Central', 'zh-Hans': '中环', 'zh-Hant': '中環' },
  local: ['zh-Hant', 'en'],
};
const everyone = ['en', 'zh-Hans', 'zh-Hant', 'ja', 'ko'];
const titles = (named: Named) => everyone.map((reader) => titleOf(named, reader));
const signs = (named: Named) => everyone.map((reader) => signOf(named, reader));

test('a reader gets the name in the own language', () => {
  assert.deepEqual(titles(tokyo), ['Tokyo', '东京', '東京', '東京', '도쿄']);
});

test('a tag with a region reads the names of its language and script', () => {
  for (const [tag, language] of [
    ['zh-Hant-HK', 'zh-Hant'],
    ['zh-HK', 'zh-Hant'],
    ['zh-TW', 'zh-Hant'],
    ['zh-Hans-SG', 'zh-Hans'],
    ['zh-CN', 'zh-Hans'],
    ['zh', 'zh-Hans'],
    ['en-GB', 'en'],
    ['ja-JP', 'ja'],
  ])
    assert.equal(languageFor(tag), language, tag);
  const names = { en: 'New York', 'zh-Hans': '纽约', 'zh-Hant': '紐約' };
  assert.deepEqual(
    ['zh-Hant-HK', 'zh-TW', 'zh-CN', 'en-GB'].map((tag) => titleOf({ names }, tag)),
    ['紐約', '紐約', '纽约', 'New York'],
  );
  assert.equal(textIn(names, 'zh-Hant-HK'), '紐約');
  assert.equal(titleOf({ names: { en: 'Banks', 'zh-Hans': '银行' } }, 'zh-Hant-HK'), '银行');
  assert.deepEqual([signOf(central, 'zh-Hant-HK'), signOf(umeda, 'zh-Hant-HK')], [undefined, undefined]);
  assert.equal(signOf(tokyo, 'ja-JP'), undefined);
});

test('the signs of a territory are in its main language, and in two in Hong Kong and Macao', () => {
  assert.deepEqual(['jp', 'kr', 'cn', 'tw', 'gb', 'hk', 'mo'].map(signsOf), [
    ['ja'],
    ['ko'],
    ['zh-Hans'],
    ['zh-Hant'],
    ['en'],
    ['zh-Hant', 'en'],
    ['zh-Hant', 'pt'],
  ]);
});

test('Chinese in the other script stands in for a name that is in one alone', () => {
  assert.equal(titleOf({ names: { en: 'Concourse', 'zh-Hant': '大堂' } }, 'zh-Hans'), '大堂');
  assert.equal(titleOf({ names: { en: 'Banks', 'zh-Hans': '银行' } }, 'zh-Hant'), '银行');
});

test('who reads Han characters gets a sign that has nothing else, and the others get English', () => {
  assert.deepEqual(titles(umeda), ['Umeda', '梅田', '梅田', '梅田', 'Umeda']);
  assert.deepEqual(titles(nippori), ['Nippori', 'Nippori', 'Nippori', 'にっぽり', 'Nippori']);
  assert.equal(titleOf(central, 'ja'), '中環');
  assert.equal(titleOf({ names: { en: 'Umekita', ja: '梅きた' }, local: ['ja'] }, 'zh-Hans'), 'Umekita');
  for (const local of [['fr'], undefined])
    assert.equal(titleOf({ names: { en: 'Paris', ja: '巴里' }, local }, 'zh-Hans'), 'Paris');
});

test('a name in English comes before the one on the signs, and any name before none', () => {
  const kazan: Named = { names: { ko: '카잔', ru: 'Казань' }, local: ['ru'] };
  assert.equal(titleOf({ ...kazan, names: { ...kazan.names, en: 'Kazan' } }, 'zh-Hans'), 'Kazan');
  assert.equal(titleOf(kazan, 'en'), 'Казань');
  assert.equal(titleOf({ names: { ko: '부산' } }, 'en'), '부산');
  assert.equal(titleOf({ names: {} }, 'en'), '');
  assert.deepEqual([titleOf(undefined, 'en'), textIn(undefined, 'en')], [undefined, undefined]);
  assert.equal(textIn({ en: 'Express', 'zh-Hans': '特快' }, 'zh-Hans'), '特快');
});

test('a sign is shown to who reads another language, unless it says the same as the title', () => {
  assert.deepEqual(signs(tokyo), ['東京', '東京', undefined, undefined, '東京']);
  assert.deepEqual(signs(umeda), ['梅田', undefined, undefined, undefined, '梅田']);
  assert.deepEqual(signs({ names: { en: 'Orchard', 'zh-Hans': '乌节', 'zh-Hant': '烏節' } }), Array(5).fill(undefined));
});

test('a sign in either script of Chinese is in the language of every Chinese reader', () => {
  const taipei: Named = { names: { en: 'Taipei', 'zh-Hans': '台北', 'zh-Hant': '臺北' }, local: ['zh-Hant'] };
  assert.deepEqual([signOf(taipei, 'zh-Hans'), signOf(taipei, 'zh-Hant')], [undefined, undefined]);
  assert.equal(signOf(taipei, 'en'), '臺北');
});

test('the signs of Hong Kong say nothing new in English or Chinese, and something to a Japanese reader', () => {
  assert.deepEqual(signs(central), [undefined, undefined, undefined, 'Central', '中環']);
});

test('a search has every name once', () => {
  assert.deepEqual(textsOf(tokyo).toSorted(), ['Tokyo', '东京', '東京', '도쿄'].toSorted());
  assert.deepEqual(textsOf({ names: { en: 'Park', ja: undefined } }), ['Park']);
});

test('the letters of a name tell its language, and the place tells whose Han characters they are', () => {
  for (const [text, region, language] of [
    ['Tokyo', 'jp', 'en'],
    ['München', 'de', 'en'],
    ['東京', 'jp', 'ja'],
    ['东京', 'jp', 'zh-Hans'],
    ['北京南', 'cn', 'zh-Hans'],
    ['金鐘', 'hk', 'zh-Hant'],
    ['にっぽり', undefined, 'ja'],
    ['オーシャン公園', 'hk', 'ja'],
    ['서울역', undefined, 'ko'],
    ['부산', 'jp', 'ko'],
    ['Київ', 'ua', 'uk'],
    ['Казань', 'ru', 'ru'],
    ['Казань', 'us', 'ru'],
    ['Казань', undefined, 'ru'],
  ] as const)
    assert.equal(languageOf(text, region), language, `${text} in ${region}`);
});

test('the columns of a source become names, without a Chinese one that is not Chinese', () => {
  const name = 'Park';
  const both = { en: name, 'zh-Hans': '公园', 'zh-Hant': '公園' };
  assert.deepEqual(namesOf({ name, zh: '公园', zhHant: '公園' }, 'sg'), both);
  assert.deepEqual(namesOf({ name, zh: '公园', zhHant: '公園', local: '공원' }, 'kr'), { ...both, ko: '공원' });
  assert.deepEqual(namesOf({ name, zh: name, zhHant: name }, 'sg'), { en: name });
  assert.deepEqual(namesOf({ name, zh: 'パーク', zhHant: 'パーク', local: 'パーク' }, 'jp'), {
    en: name,
    ja: 'パーク',
  });
  assert.deepEqual(namesOf({ name: '東京' }, 'jp'), { ja: '東京' });
  for (const name of ['岩出店', '大庄店', '株式会社岩手銀行', '野村證券株式会社'])
    assert.deepEqual(namesOf({ name }, 'jp'), { ja: name });
  assert.deepEqual(namesOf({ name: '东京' }, 'jp'), { 'zh-Hans': '东京' });
  assert.deepEqual(namesOf({ name: '合作金庫商業銀行股份有限公司' }, 'jp'), {
    'zh-Hant': '合作金庫商業銀行股份有限公司',
  });
  assert.deepEqual(namesOf({}), {});
});

test('the local column fills a gap and replaces no name that is there', () => {
  assert.deepEqual(namesOf({ name: 'Kyoto', local: '京都駅' }, 'jp'), { en: 'Kyoto', ja: '京都駅' });
  assert.deepEqual(namesOf({ name: '京都', local: '京都駅' }, 'jp'), { ja: '京都' });
  const chinese = { 'zh-Hans': '中环', 'zh-Hant': '中環' };
  assert.deepEqual(namesOf({ name: 'Central', zh: '中环', zhHant: '中環', local: '中環站' }, 'hk'), {
    en: 'Central',
    ...chinese,
  });
  assert.deepEqual(namesOf({ name: 'Central', local: '中環' }), { en: 'Central' });
});

test('an entity names the languages of its signs where they are not in English alone', () => {
  assert.deepEqual(calledIn('jp', { name: 'Tokyo', local: '東京' }), {
    names: { en: 'Tokyo', ja: '東京' },
    local: ['ja'],
  });
  assert.deepEqual(calledIn('hk', { name: 'Central' }), { names: { en: 'Central' }, local: ['zh-Hant', 'en'] });
  assert.deepEqual(calledIn('sg', { name: 'Orchard' }), { names: { en: 'Orchard' } });
});
