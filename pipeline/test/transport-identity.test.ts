import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { kilometers } from '../src/distance.ts';
import {
  assign,
  type Claim,
  Identities,
  type Identity,
  readIdentities,
  resolveAll,
  sameName,
  writeIdentities,
} from '../src/transport/identity.ts';
import { accept, type Draft, rename, resolveDraft } from '../src/transport/import.ts';
import type { Point } from '../src/transport/model.ts';

type Row = [operator: string, name: string, codes: string, x: number, y: number];
const { editions }: { editions: Record<string, Row[]> } = JSON.parse(
  readFileSync(new URL('fixtures/n02-stations.json', import.meta.url), 'utf8'),
);

/** One edition as its adapter would hand it over, under keys that say nothing about the edition before. */
const draftOf = (rows: Row[]) =>
  ({
    manifest: { id: 'jp-rail', language: 'ja', identifiedBy: ['n02'] },
    places: rows.map(([operator, local, codes, x, y], i) => ({
      id: `row ${i}`,
      kind: 'station',
      name: 'Station',
      zh: '站',
      zhHant: '站',
      local,
      operators: [operator],
      position: [x, y],
      codes: codes.split(' ').map((value) => ({ scheme: 'n02', value })),
    })),
    lines: [],
    patterns: [],
    timetables: [],
    links: [],
    exits: [],
    fares: [],
    versions: {},
    operators: [],
    proposals: new Map(rows.map(([, , codes], i) => [`row ${i}`, codes.split(' ')[0]])),
  }) as unknown as Draft;

/** Runs every edition against the registry that the edition before it left, as a file and not as objects. */
function replay(order: (rows: Row[]) => Row[] = (rows) => rows) {
  let registry = writeIdentities([]);
  return Object.entries(editions).map(([version, rows]) => {
    const draft = draftOf(order(rows));
    const before = readIdentities(registry);
    const resolved = resolveDraft(draft, new Identities(before));
    const { ids, identities } = accept(resolved, 'jp', version, new Set());
    registry = writeIdentities(identities);
    const stations = new Map(
      draft.places.map(({ id, local, operators, position }) => [
        ids.get(id)!,
        { label: `${operators!.join()} ${local}`, position: position as Point },
      ]),
    );
    return { version, draft, before, resolved, ids, identities, stations };
  });
}
/** What each identity stood for, with the year in which that began. */
function histories(runs: ReturnType<typeof replay>) {
  const found: Record<string, string[]> = {};
  for (const id of new Set(runs.flatMap(({ stations }) => [...stations.keys()])))
    for (const { version, stations } of runs) {
      const label = stations.get(id)?.label ?? 'gone';
      const list = (found[id] ??= []);
      if (label !== (list.at(-1)?.slice(5) ?? 'gone')) list.push(`${version.slice(0, 4)} ${label}`);
    }
  return found;
}
const runs = replay();

test('four editions of the Japanese stations keep every identity with its station', () => {
  assert.deepEqual(histories(runs), {
    'jp-002092': ['2022 西日本旅客鉄道 金沢'],
    'jp-002093': ['2022 IRいしかわ鉄道 金沢'],
    'jp-002155': ['2022 東武鉄道 江曽島', '2024 東武鉄道 江曾島'],
    'jp-002160': ['2022 西日本旅客鉄道 松任', '2024 IRいしかわ鉄道 松任'],
    'jp-002267': ['2022 西日本旅客鉄道 小松', '2024 IRいしかわ鉄道 小松'],
    'jp-002392': ['2022 西日本旅客鉄道 加賀温泉', '2024 IRいしかわ鉄道 加賀温泉'],
    'jp-002425': ['2022 西日本旅客鉄道 大聖寺', '2024 ハピラインふくい 大聖寺'],
    'jp-002529': ['2022 西日本旅客鉄道 芦原温泉', '2024 ハピラインふくい 芦原温泉'],
    'jp-002688': ['2022 えちぜん鉄道 福井'],
    'jp-002689': ['2022 西日本旅客鉄道 福井', '2024 ハピラインふくい 福井'],
    'jp-002714': ['2022 西日本旅客鉄道 越前花堂'],
    'jp-002715': ['2024 ハピラインふくい 越前花堂'],
    'jp-003145': ['2022 東武鉄道 新鎌ヶ谷'],
    'jp-003146': ['2022 京成電鉄 新鎌ヶ谷'],
    'jp-003147': ['2022 北総鉄道 新鎌ヶ谷'],
    'jp-003149': ['2022 新京成電鉄 新鎌ヶ谷', '2025 gone'],
    'jp-003747': ['2022 新京成電鉄 京成津田沼', '2025 gone'],
    'jp-003748': ['2022 京成電鉄 京成津田沼'],
    'jp-003796': ['2022 東京都 宝町'],
    'jp-004003': ['2022 西日本旅客鉄道 敦賀'],
    'jp-004004': ['2024 ハピラインふくい 敦賀'],
    'jp-005594': ['2022 十国峠 十国登り口', '2023 十国峠 十国峠山麓'],
    'jp-005595': ['2022 十国峠 十国峠', '2023 十国峠 十国峠山頂'],
    'jp-005989': ['2022 名古屋鉄道 三河知立'],
    'jp-007685': ['2022 水島臨海鉄道 福井'],
    'jp-007710': ['2022 大阪市高速電気軌道 中百舌鳥'],
    'jp-007711': ['2022 南海電気鉄道 中百舌鳥'],
    'jp-007712': ['2022 泉北高速鉄道 中百舌鳥', '2025 gone'],
    'jp-007846': ['2022 泉北高速鉄道 泉ヶ丘', '2023 泉北高速鉄道 泉ケ丘', '2025 南海電気鉄道 泉ケ丘'],
    'jp-009816': ['2022 長崎電気軌道 銭座町', '2025 長崎電気軌道 スタジアムシティノース'],
    'jp-009817': ['2022 長崎電気軌道 宝町', '2025 長崎電気軌道 スタジアムシティサウス'],
    'jp-010174': ['2024 IRいしかわ鉄道 西松任'],
    'jp-010175': ['2024 IRいしかわ鉄道 大聖寺'],
    'jp-010176': ['2024 西日本旅客鉄道 小松'],
    'jp-010177': ['2024 西日本旅客鉄道 加賀温泉'],
    'jp-010178': ['2024 西日本旅客鉄道 芦原温泉'],
    'jp-010179': ['2024 西日本旅客鉄道 福井'],
    'jp-010180': ['2024 西日本旅客鉄道 越前たけふ'],
    'jp-010187': ['2025 東日本旅客鉄道 上所'],
  });
});

test('no identity moves to a station somewhere else, and none is given twice', () => {
  for (const [i, { draft, identities, stations }] of runs.entries()) {
    assert.equal(stations.size, draft.places.length);
    assert.doesNotThrow(() => new Identities(identities));
    for (const [id, { position, label }] of stations) {
      const before = runs[i - 1]?.stations.get(id);
      if (before) assert.ok(kilometers(before.position, position) < 1, `${id} ${label}`);
    }
  }
});

test('the order of a source changes no identity', () => {
  assert.deepEqual(histories(replay((rows) => rows.toReversed())), histories(runs));
});

test('a record that fits no identity for certain waits for a person', () => {
  const waiting = (at: number) =>
    runs[at].resolved.review.map(({ reason, claim }) => `${reason} ${claim.operators.join()} ${claim.name}`).sort();
  assert.deepEqual(waiting(1), []);
  assert.deepEqual(waiting(2), [
    'conflict IRいしかわ鉄道 金沢',
    'conflict ハピラインふくい 敦賀',
    'conflict ハピラインふくい 越前花堂',
    'conflict 西日本旅客鉄道 金沢',
    'moved 西日本旅客鉄道 加賀温泉',
    'moved 西日本旅客鉄道 小松',
    'moved 西日本旅客鉄道 福井',
    'moved 西日本旅客鉄道 芦原温泉',
    'unknown IRいしかわ鉄道 大聖寺',
    'unknown IRいしかわ鉄道 西松任',
    'unknown 西日本旅客鉄道 越前たけふ',
  ]);
  assert.deepEqual(waiting(3), [
    'conflict IRいしかわ鉄道 金沢',
    'conflict 京成電鉄 京成津田沼',
    'conflict 京成電鉄 新鎌ヶ谷',
    'conflict 南海電気鉄道 中百舌鳥',
    'conflict 西日本旅客鉄道 敦賀',
    'moved ハピラインふくい 敦賀',
    'moved 西日本旅客鉄道 金沢',
    'unknown 東日本旅客鉄道 上所',
  ]);
});

test('without acceptance no record gets an identity and no network comes of it', () => {
  for (const { draft, before, resolved } of runs) {
    assert.deepEqual(resolved.identities.map(({ id }) => id).sort(), before.map(({ id }) => id).sort());
    for (const { key } of resolved.review) assert.ok(!resolved.ids.has(key));
    if (resolved.review.length)
      assert.throws(() => rename(draft, resolved.ids, resolved.identities), /jp-rail: row \d+ has no identifier/);
  }
});

test('a code that another station has now stays with its former owner, with its last day', () => {
  const codes = (at: number, id: string) =>
    runs[at].identities.find((row) => row.id === id)!.codes.map(({ value, to }) => (to ? `${value} to ${to}` : value));
  assert.deepEqual(codes(2, 'jp-002092').sort(), ['002092 to 2024-12-31', '002093', '002094 to 2024-12-31']);
  assert.deepEqual(codes(2, 'jp-002093').sort(), ['002092', '002093 to 2024-12-31']);
  assert.deepEqual(codes(3, 'jp-003747'), ['003747 to 2025-12-31']);
  assert.deepEqual(codes(3, 'jp-003748').sort(), ['003747', '003748', '003749']);
});

const row = (id: string, name: string, operators: string[], codes: string[], kind = 'station'): Identity => ({
  id,
  kind,
  name,
  operators,
  codes: codes.map((value) => ({ scheme: 'n02', value })),
});
const claim = (name: string, operators: string[], codes: string[], kind = 'station'): Claim => {
  const { id: _, ...rest } = row('', name, operators, codes, kind);
  return rest;
};

test('a code is believed only when the name or the operator agrees', () => {
  const known = new Identities([
    row('a', '中央', ['east'], ['1']),
    row('b', '港町', ['east'], ['2']),
    row('c', '中央', ['west'], ['3']),
  ]);
  assert.deepEqual(known.resolve(claim('中央', ['east'], ['1'])), { id: 'a' });
  assert.deepEqual(known.resolve(claim('中央', ['south'], ['1'])), { id: 'a', changed: 'operator' });
  assert.deepEqual(known.resolve(claim('新中央', ['east'], ['1'])), { id: 'a', changed: 'name' });
  assert.deepEqual(known.resolve(claim('山手', ['south'], ['1'])), { review: 'conflict', candidates: ['a'] });
  assert.deepEqual(known.resolve(claim('港町', ['east'], ['1'])), { review: 'conflict', candidates: ['a', 'b'] });
  assert.deepEqual(known.resolve(claim('中央', ['west'], ['1'])), { review: 'conflict', candidates: ['a', 'c'] });
  assert.deepEqual(known.resolve(claim('中央', ['east'], ['1', '2'])), { review: 'conflict', candidates: ['a', 'b'] });
  assert.deepEqual(known.resolve(claim('中央', ['east'], ['9'])), { review: 'moved', candidates: ['a'] });
  assert.deepEqual(known.resolve(claim('中央', ['south'], ['9'])), { review: 'unknown', candidates: [] });
});

test('a record or an identity without an operator agrees with every one', () => {
  const known = new Identities([row('a', '中央', [], ['1']), row('b', '港町', ['east'], ['2'])]);
  assert.deepEqual(known.resolve(claim('中央', ['east'], ['1'])), { id: 'a' });
  assert.deepEqual(known.resolve(claim('港町', [], ['2'])), { id: 'b' });
});

test('a former code leads to nobody, and a line never answers for a place', () => {
  const known = new Identities([
    { ...row('a', '中央', ['east'], []), codes: [{ scheme: 'n02', value: '1', to: '2024-12-31' }] },
    row('b', '港町', ['east'], ['1']),
    row('l', '中央', ['east'], ['1'], 'line'),
  ]);
  assert.deepEqual(known.resolve(claim('港町', ['east'], ['1'])), { id: 'b' });
  assert.deepEqual(known.resolve(claim('中央', ['east'], ['1'], 'line')), { id: 'l' });
  assert.deepEqual(known.resolve(claim('港町', ['east'], ['1'], 'stop')), { id: 'b' });
});

test('two records for one identity leave it with the one that changed nothing', () => {
  const known = new Identities([row('a', '中央', ['east'], ['1', '2'])]);
  const conflict = { review: 'conflict', candidates: ['a'] };
  assert.deepEqual(resolveAll(known, [claim('中央', ['west'], ['2']), claim('中央', ['east'], ['1'])]), [
    conflict,
    { id: 'a' },
  ]);
  assert.deepEqual(resolveAll(known, [claim('中央', ['east'], ['2']), claim('中央', ['east'], ['1'])]), [
    conflict,
    conflict,
  ]);
});

test('an identity or a current code cannot be in the registry twice', () => {
  assert.throws(() => new Identities([row('a', 'A', [], ['1']), row('a', 'B', [], ['2'])]), /a is assigned twice/);
  assert.throws(() => new Identities([row('a', 'A', [], ['1']), row('b', 'B', [], ['1'])]), /n02:1 names a and b/);
});

test('the registry reads back what it wrote, in an order that does not depend on the import', () => {
  const rows: Identity[] = [
    row('b', '中央', [], ['2']),
    {
      ...row('a', '泉ヶ丘 駅', ['east', 'west'], []),
      codes: [
        { scheme: 'route', value: 'toei:100% A@B\t線', from: '2020-01-01' },
        { scheme: 'n02', value: '1', from: '2020-01-01', to: '2024-12-31' },
        { scheme: 'n02', value: '2', to: '2024-12-31' },
      ],
    },
    row('z', '本線', ['east'], ['2'], 'line'),
  ];
  const text = writeIdentities(rows);
  assert.deepEqual(
    readIdentities(text).map(({ id }) => id),
    ['z', 'a', 'b'],
  );
  assert.deepEqual(readIdentities(text)[1], rows[1]);
  assert.equal(writeIdentities(rows.toReversed()), text);
  assert.equal(writeIdentities(readIdentities(text)), text);
});

test('a registry with other columns is refused', () => {
  assert.throws(() => readIdentities('id\tname\na\tA\n'), /starts with its column names/);
  const [header] = writeIdentities([]).split('\n');
  for (const line of ['a\tstation\t\tA\t', 'a\tstation\t\tA', 'a\tstation\t\tA\tn02:1\tmore'])
    assert.throws(() => readIdentities(`${header}\n${line}\n`), /Not an identity/, line);
});

test('width, case, spaces and brackets make no other name, and a character does', () => {
  assert.ok(sameName('ＪＲ 難波（大阪）') === sameName('jr難波'));
  assert.ok(sameName("King's Cross") === sameName('Kings-Cross'));
  assert.ok(sameName('江曽島') !== sameName('江曾島'));
});

test('a new identity is readable and never one that is taken', () => {
  const taken = new Set(['jp-tokyo', 'jp-tokyo-2']);
  assert.equal(assign('jp', 'Shin-Ōsaka Station', taken), 'jp-shin-osaka-station');
  assert.equal(assign('jp', "King's Cross", taken), 'jp-kings-cross');
  assert.equal(assign('jp', 'Tokyo', taken), 'jp-tokyo-3');
  assert.equal(assign('jp', 'jp-tokyo', taken), 'jp-tokyo-3');
  assert.throws(() => assign('jp', '東京', taken), /No letters to name 東京/);
});
