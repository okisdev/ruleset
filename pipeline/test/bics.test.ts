import assert from 'node:assert/strict';
import test from 'node:test';
import { fileOf, legalNames, newestFile, tableOf } from '../src/refresh/bics.ts';

test('the newest table of the page is read', () => {
  const link = (id, date) =>
    `<a href="https://mapping.gleif.org/api/v2/bic-lei/${id}/download">LEI-BIC-${date}.zip</a>`;
  assert.deepEqual(newestFile(`${link('a', '20261127')} ${link('b', '20261225')} ${link('c', '20260130')}`), {
    url: 'https://mapping.gleif.org/api/v2/bic-lei/b/download',
    date: '2026-12-25',
  });
  assert.throws(() => newestFile('<p>Moved</p>'), /no file found/);
});

test('a name in another script gets its best form in Latin letters', () => {
  const chinese = {
    legalName: { name: '恒生  銀行有限公司' },
    otherNames: [{ type: 'TRADING_OR_OPERATING_NAME', name: 'HASE' }],
    transliteratedOtherNames: [{ type: 'PREFERRED_ASCII_TRANSLITERATED_LEGAL_NAME', name: 'HANG SENG BANK LIMITED' }],
  };
  assert.deepEqual(legalNames(chinese), { name: 'HANG SENG BANK LIMITED', local: '恒生 銀行有限公司' });
  assert.deepEqual(legalNames({ legalName: { name: '苏州银行' } }), { name: '苏州银行' });
  assert.deepEqual(legalNames({ legalName: { name: 'Crédit Agricole S.A.' } }), { name: 'Crédit Agricole S.A.' });
});

test('branches join their institution, and the main holder of a shared code names it', () => {
  const rows = [
    ['A', 'BANKHKHHXXX'],
    ['A', 'BANKHKHH123'],
    ['A', 'BANKSGSGXXX'],
    ['B', 'BANKHKHHXXX'],
    ['C', 'GONEHKHHXXX'],
  ].map(([lei, bic]) => ({ lei, bic }));
  const territories = tableOf(
    rows,
    new Map([
      ['A', { name: 'Example Bank', local: '例行' }],
      ['B', { name: 'Fund' }],
    ]),
  );
  assert.deepEqual([...territories.keys()], ['hk', 'sg']);
  assert.deepEqual(
    [...territories.get('hk')!],
    [['BANKHKHH', { names: { en: 'Example Bank', 'zh-Hant': '例行' }, lei: 'A' }]],
  );
  assert.equal(
    fileOf(territories.get('hk')!),
    '{\n  "BANKHKHH": {"names":{"en":"Example Bank","zh-Hant":"例行"},"lei":"A"}\n}\n',
  );
});

test('a local name with more Latin letters than its own keeps the English one beside it', () => {
  const [name, local] = ['Optima bank S.A.', 'ΤΡΑΠΕΖΑ OPTIMA BANK A.E.'];
  const territories = tableOf([{ lei: 'A', bic: 'IBOGGRAAXXX' }], new Map([['A', { name, local }]]));
  assert.deepEqual(territories.get('gr')!.get('IBOGGRAA')!.names, { en: name, el: local });
});
