import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { PageDirectory } from '../src/formats.ts';
import { addNames, splitNames } from '../src/page-names.ts';
import { page } from '../src/paths.ts';

const tokyo = { en: 'Tokyo', 'zh-Hans': '东京', 'zh-Hant': '東京', ja: '東京' };
const whole = {
  types: { bank: { en: 'Bank', 'zh-Hans': '银行', 'zh-Hant': '銀行' } },
  brands: [{ id: 'tea', names: { en: 'Tea' }, about: { en: 'Tea shops', 'zh-Hans': '茶店', 'zh-Hant': '茶店' } }],
  transport: [{ id: 'metro', names: { en: 'Metro', 'zh-Hant': '地鐵', 'zh-Hans': '地铁' }, local: ['zh-Hant', 'en'] }],
  cities: [{ id: 'jp-tokyo', names: tokyo, local: ['ja'] }],
  airports: [{ id: 'jp-haneda', names: { en: 'Haneda', ko: '하네다' }, city: { id: 'jp-tokyo', names: tokyo } }],
} as unknown as PageDirectory;

test('the directory keeps English names and those on signs, and a list for each other language puts the rest back', () => {
  const before = structuredClone(whole);
  const { directory, lists } = splitNames(whole);
  assert.deepEqual(whole, before);
  assert.deepEqual(directory.cities[0].names, { en: 'Tokyo', ja: '東京' });
  assert.deepEqual(directory.transport[0].names, { en: 'Metro', 'zh-Hant': '地鐵' });
  assert.deepEqual([...lists.keys()].sort(), ['ja', 'ko', 'zh-Hans', 'zh-Hant']);
  assert.deepEqual(lists.get('zh-Hans'), ['银行', 0, '茶店', '地铁', '东京', 0, '东京']);
  for (const [tag, list] of lists) addNames(directory, tag, list);
  assert.deepEqual(directory, before);
});

test('an entry without an English name keeps the ones that it has', () => {
  const { directory, lists } = splitNames({ ...whole, cities: [{ ...whole.cities[0], names: { ko: '도쿄' } }] });
  assert.deepEqual(directory.cities[0].names, { ko: '도쿄' });
  assert.deepEqual(lists.get('ko'), [0, 0, 0, 0, 0, '하네다']);
});

test('no names are left in the built directory that a language file should hold', () => {
  const directory = JSON.parse(readFileSync(join(page, 'directory.json'), 'utf8'));
  const files = readdirSync(join(page, 'names'));
  assert.ok(files.includes('zh-Hans.json') && files.includes('zh-Hant.json'));
  const left: string[] = [];
  const walk = (value: unknown, path: string) => {
    if (typeof value !== 'object' || value === null) return;
    const { local = [] } = value as { local?: string[] };
    for (const [key, entry] of Object.entries(value)) {
      const where = `${path}.${key}`;
      if ((key === 'names' || key === 'about') && typeof entry === 'object')
        left.push(
          ...Object.keys(entry).flatMap((tag) => (tag === 'en' || local.includes(tag) ? [] : [`${where} ${tag}`])),
        );
      else if (Array.isArray(value) || path === '' || key === 'city') walk(entry, where);
    }
  };
  walk(directory, '');
  assert.deepEqual(left, []);
});
