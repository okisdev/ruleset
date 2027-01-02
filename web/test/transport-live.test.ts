import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { LiveCall, LiveTrain } from 'atlas-pipeline/transport/live';
import type { LiveKeys, NetworkEntry } from 'atlas-pipeline/transport/model';
import { at, city, line, netOf, place } from '../../pipeline/test/transport-sample.ts';
import { openNetwork } from '../src/transport/data.ts';
import { boardKeys, boardOf, callOf, coded, drawArrivals, drawTrains, lineCoded } from '../src/transport/live.ts';
import { serveNetworks } from './published.ts';

const board = (value: string, rest = {}) => ({ scheme: 'board', value, ...rest });
const live = {
  boards: { format: 'city-board', source: 'city', scheme: 'board' },
  trains: { format: 'city-trains', source: 'city', scheme: 'track' },
};
const net = netOf({
  entry: { live } as Partial<NetworkEntry>,
  places: [
    place('a', 0, 0, { codes: [board('A'), board('SHARED'), board('OLD', { to: '2026-01-01' })] }),
    place('b', 1, 0, { codes: [board('B'), board('SHARED'), { scheme: 'track', value: 'T.b' }] }),
    place('c', 2, 0, { codes: [board('C'), { scheme: 'track', value: 'T.c' }, { scheme: 'sign', value: 'D' }] }),
    place('d', 3, 0, { codes: [board('D'), board('T.b', { to: '2026-01-01' })] }),
    place('lost', 0, 0, { position: undefined, codes: [{ scheme: 'track', value: 'T.lost' }] }),
  ],
  lines: [
    line('base', { role: 'infrastructure', sign: '7' }),
    line('seven', { sign: '7e' }),
    line('loop', { sign: '8' }),
    line('coded', { codes: [board('7E')] }),
  ],
  patterns: [
    { id: 'seven.1', lines: ['seven'], calls: ['a', 'b', 'c'] },
    { id: 'seven.2', lines: ['seven'], calls: ['a', 'b', 'd'] },
    { id: 'loop.1', lines: ['loop'], calls: ['a', 'b', 'c', 'a', 'd', 'a'] },
  ],
});
const row = (rest: Partial<LiveCall>): LiveCall => ({ line: '8', ...rest });

test('a feed is asked for the codes that the open places have now, each once', () => {
  assert.deepEqual(boardKeys(net, ['a', 'b', 'nobody']), ['A', 'SHARED', 'B']);
  assert.deepEqual(boardKeys(netOf({ entry: { live: {} } as Partial<NetworkEntry>, places: net.places }), ['a']), []);
});

test('a code means a place in the scheme of its feed alone', () => {
  assert.equal(coded(net, 'boards', 'D')?.id, 'd');
  assert.equal(coded(net, 'trains', 'T.b')?.id, 'b');
  for (const [kind, code] of [
    ['boards', 'T.b'],
    ['boards', 'OLD'],
    ['trains', 'D'],
    ['trains', 'Other.Main.Far'],
    ['status', 'A'],
    ['boards', undefined],
  ] as const)
    assert.equal(coded(net, kind, code), undefined, `${kind} ${code}`);
});

test('a line goes by the code of the feed before its sign, and never means the track', () => {
  assert.equal(lineCoded(net, 'boards', '7E')?.id, 'coded');
  assert.equal(lineCoded(net, 'trains', '7E')?.id, 'seven');
  assert.equal(lineCoded(net, 'boards', '7'), undefined);
});

test('an arrival means the call of the only pattern that fits, on a loop the one of its visit', () => {
  const call = (places: string[], rest: Partial<LiveCall>) => {
    const found = callOf(net, places, row(rest));
    return found && [found.pattern.id, found.index];
  };
  assert.deepEqual(call(['b'], { line: '7e', to: 'D' }), ['seven.2', 1]);
  assert.equal(call(['b'], { line: '7e' }), undefined);
  assert.equal(call(['b'], { line: '7e', to: 'A' }), undefined);
  assert.equal(call(['c'], { line: '7e', to: 'C' }), undefined);
  assert.deepEqual(call(['a'], { to: 'A' }), ['loop.1', 0]);
  assert.deepEqual(call(['a'], { to: 'A', visit: 2 }), ['loop.1', 3]);
  assert.equal(call(['a'], { to: 'A', visit: 3 }), undefined);
  assert.equal(call(['a'], { line: '9' }), undefined);
});

test('a bus with a position is on the map and opens the direction that it drives in', () => {
  const { features } = drawArrivals(
    net,
    ['b'],
    [
      row({ line: '7e', to: 'D', position: at(0.5) }),
      row({ line: '7e', position: at(0.6) }),
      row({ line: '7e', to: 'C' }),
    ],
    ({ line }) => `${line} soon`,
  );
  assert.deepEqual(
    features.map(({ geometry, properties }) => [
      (geometry as GeoJSON.Point).coordinates,
      properties?.number,
      properties?.line,
      properties?.pattern,
      properties?.open,
    ]),
    [
      [at(0.5), '7e soon', 'seven', 'seven.2', '{"line":"seven","pattern":"seven.2"}'],
      [at(0.6), '7e soon', 'seven', undefined, undefined],
    ],
  );
});

test('a train stands at its station or between two, and one at an unknown place is left out', () => {
  const train = (from: string, to?: string): LiveTrain => ({
    number: from + to,
    kind: 'Local',
    from,
    to,
    delay: 0,
    updated: 0,
  });
  const { features } = drawTrains(net, [
    train('T.b'),
    train('T.b', 'T.c'),
    train('T.c', 'T.b'),
    train('T.b', 'Other.Far'),
    train('Other.Far', 'T.b'),
    train('T.lost', 'T.b'),
  ]);
  const shown = features.map(({ geometry, properties }) => [
    (geometry as GeoJSON.Point).coordinates.map((value) => Math.round(value * 1e5) / 1e5),
    properties?.stopped,
    Math.round(properties?.bearing),
  ]);
  assert.deepEqual(shown, [
    [at(1), true, 0],
    [at(1.5), false, 90],
    [at(1.5), false, -90],
    [at(1), true, 0],
  ]);
});

test('the sample of the pipeline has live codes that lead to its places', () => {
  const { places, lines, patterns, manifest } = city();
  const sample = netOf({ entry: manifest as unknown as NetworkEntry, places, lines, patterns });
  assert.deepEqual(boardKeys(sample, ['central']), ['RED-CEN']);
  assert.equal(lineCoded(sample, 'trains', 'RED')?.id, 'red');
});

test('every key that the Worker accepts stands for a place or a line of the page', async () => {
  serveNetworks();
  const keys: LiveKeys = JSON.parse(readFileSync(new URL('../../dist/live.json', import.meta.url), 'utf8'));
  for (const [id, { boards, trains }] of Object.entries(keys)) {
    const own = await openNetwork(id);
    const places = new Set(
      boardKeys(
        own,
        own.places.map((entry) => entry.id),
      ),
    );
    assert.deepEqual(
      boards?.keys?.filter((key) => !places.delete(key) || !coded(own, 'boards', key)?.position) ?? [],
      [],
      id,
    );
    assert.deepEqual([...places], [], id);
    for (const key of trains?.keys ?? []) assert.ok(lineCoded(own, 'trains', key), `${id} ${key}`);
  }
});

test('the codes that the feeds answer with lead to stations and lines', async () => {
  serveNetworks();
  const [hongKong, japan, singapore] = [
    await openNetwork('hk-transit'),
    await openNetwork('jp-rail'),
    await openNetwork('sg-transit'),
  ];
  assert.ok(['EAL-ADM', 'ISL-ADM'].every((key) => boardKeys(hongKong, ['hk-adm']).includes(key)));
  assert.equal(coded(hongKong, 'boards', 'EAL-LOW')?.id, 'hk-low');
  assert.deepEqual(
    ['EAL', '614P', '614p', '751P*'].map((code) => lineCoded(hongKong, 'boards', code)?.id),
    ['hk-east-rail-line', 'hk-light-rail-614p', 'hk-light-rail-614p', undefined],
  );
  const line = lineCoded(japan, 'trains', 'Toei.Asakusa')!;
  const station = coded(japan, 'trains', 'Toei.Asakusa.Shimbashi')!;
  assert.equal(station.names.ja, '新橋駅');
  assert.ok(station.position && japan.linesAt([station.id]).includes(line));
  assert.equal(coded(japan, 'trains', 'Keisei.Main.KeiseiTakasago'), undefined);

  const bus = lineCoded(singapore, 'boards', '190')!;
  for (const pattern of singapore.patternsOf(bus.id)) {
    const to = singapore.code(singapore.place(pattern.calls.at(-1))!, 'lta-stop');
    const found = callOf(singapore, [pattern.calls[5]], row({ line: '190', to }));
    assert.deepEqual([found?.pattern.id, found?.index], [pattern.id, 5]);
  }
});

test('the boards of a place are one, which is as old as the oldest and names what is missing', () => {
  const calls = (...lines: string[]) => lines.map((line) => row({ line }));
  assert.equal(boardOf(['A', 'B'], [undefined, undefined]), undefined);
  const both = boardOf(
    ['A', 'B'],
    [
      { updated: 9, rows: calls('8'), message: 'Crowded' },
      { updated: 5, rows: calls('7e'), message: 'Crowded', delayed: true, unknown: true },
    ],
  )!;
  assert.deepEqual(
    both.rows.map(({ line, key }) => [line, key]),
    [
      ['8', 'A'],
      ['7e', 'B'],
    ],
  );
  assert.deepEqual(
    [both.updated, both.messages, both.delayed, both.unknown, both.partial],
    [5, ['Crowded'], true, false, false],
  );
  const one = boardOf(['A', 'B'], [undefined, { updated: 5, rows: [], unknown: true }])!;
  assert.deepEqual([one.partial, one.unknown, one.messages], [true, true, []]);
});
