import assert from 'node:assert/strict';
import test from 'node:test';
import { labelsOf, LIGHT, styleOf } from '../src/page/style.ts';
import { en, type Words } from '../src/page/words/en.ts';
import { zhHant } from '../src/page/words/zh-hant.ts';

Object.assign(globalThis, { location: new URL('https://atlas.test/') });

test('every label of the map that depends on the language changes with it', () => {
  const empty = { type: 'FeatureCollection' as const, features: [] };
  const textsOf = (words: Words) =>
    new Map(
      styleOf(LIGHT, empty, words, true, empty).layers.flatMap(({ id, ...layer }) =>
        ['text-field', 'text-font'].map((property): [string, string] => [
          `${id} ${property}`,
          JSON.stringify((('layout' in layer && layer.layout) || {})[property as never]) ?? '',
        ]),
      ),
    );
  const changed = labelsOf(zhHant).map(([layer, property]) => `${layer} ${property}`);
  const other = textsOf(zhHant);
  const differs = [...textsOf(en)].filter(([key, text]) => text !== other.get(key)).map(([key]) => key);
  assert.ok(differs.includes('street-name text-field'));
  assert.equal(other.get('town text-field'), '["get","title"]');
  const street = ['coalesce', ['get', 'name:zh-Hant'], ['get', 'name:zh'], ['get', 'name'], ''];
  assert.equal(other.get('street-name text-field'), JSON.stringify(street));
  assert.deepEqual(
    differs.filter((key) => !changed.includes(key)),
    [],
  );
});

test('no label of the map shows an ID', () => {
  const empty = { type: 'FeatureCollection' as const, features: [] };
  const shown = styleOf(LIGHT, empty, en, true, empty).layers.filter(
    (layer) =>
      layer.type === 'symbol' &&
      layer.source !== 'flights' &&
      /\["get","(code|id)"\]/.test(JSON.stringify(layer.layout?.['text-field']) ?? ''),
  );
  assert.deepEqual(
    shown.map(({ id }) => id),
    [],
  );
});
