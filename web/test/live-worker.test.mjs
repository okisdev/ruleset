import assert from 'node:assert/strict';
import test from 'node:test';
import networks from '../../dist/live.json' with { type: 'json' };
import { formats } from '../src/worker/formats/index.ts';
import worker from '../src/worker/index.ts';
import { handleLive } from '../src/worker/live.ts';

const origin = 'https://atlas.harisfox.com';
const keys = {
  here: {
    boards: { format: 'mtr-next-train', keys: ['EAL-EXC', 'LR-600'] },
    trains: { format: 'odpt-trains', keys: ['Toei.Mita', 'Other.Main'] },
    status: { format: 'odpt-status', keys: ['Toei', 'Other'] },
  },
  there: {
    boards: { format: 'arrivelah', keys: ['09023'] },
    trains: { format: 'of-tomorrow', keys: ['1'] },
    status: { format: 'td-traffic-news' },
  },
};

/** Counts what goes upstream, where every feed answers with the same body. */
function upstream(t, answer) {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (request) => {
    sent.push(request);
    return answer(request);
  });
  return sent;
}
const buses = () => Response.json({ services: [] });
const ask = (path, options, context) => handleLive(new Request(origin + path, options), keys, context);

test('every format that a network names has an adapter', () => {
  const used = Object.values(networks).flatMap((feeds) => Object.values(feeds).map(({ format }) => format));
  assert.ok(used.length > 0);
  assert.deepEqual(new Set(used), new Set(Object.keys(formats)));
});

test('an address that is not in the key list never reaches a feed', async (t) => {
  const sent = upstream(t, buses);
  for (const path of [
    '/live/',
    '/live/here',
    '/live/here/boards',
    '/live/here/boards/',
    '/live/here/boards/EAL-EXH',
    '/live/here/boards/eal-exc',
    '/live/here/boards/EAL-EXC/x',
    '/live/here/boards/09023',
    '/live/here/trains/EAL-EXC',
    '/live/here/status/Toei',
    '/live/here/times/EAL-EXC',
    '/live/there/boards/00000',
    '/live/there/trains/1',
    '/live/nowhere/status',
    '/live/constructor/status',
    '/live/__proto__/boards/EAL-EXC',
  ])
    assert.equal((await ask(path)).status, 404, path);
  assert.equal(sent.length, 0);
});

test('each feed is asked at its own address and for the keys of the network only', async (t) => {
  const sent = upstream(t, () => new Response(null, { status: 500 }));
  for (const path of [
    '/live/here/boards/EAL-EXC',
    '/live/here/boards/LR-600',
    '/live/here/trains/Toei.Mita',
    '/live/here/trains/Other.Main',
    '/live/here/status',
    '/live/there/boards/09023',
    '/live/there/status',
  ])
    assert.equal((await ask(path)).status, 503, path);
  assert.deepEqual(
    sent.map(({ url }) => url),
    [
      'https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line=EAL&sta=EXC',
      'https://rt.data.gov.hk/v1/transport/mtr/lrt/getSchedule?station_id=600&with_special=1',
      'https://api-public.odpt.org/api/v4/odpt:Train?odpt:railway=odpt.Railway:Toei.Mita',
      'https://api-public.odpt.org/api/v4/odpt:Train?odpt:railway=odpt.Railway:Other.Main',
      'https://api-public.odpt.org/api/v4/odpt:TrainInformation?odpt:operator=odpt.Operator:Toei,odpt.Operator:Other',
      'https://arrivelah2.busrouter.sg/?id=09023',
      'https://www.td.gov.hk/tc/special_news/trafficnews.xml',
    ],
  );
});

test('an answer may be reused for as long as its format says', () => {
  const seconds = Object.fromEntries(Object.entries(formats).map(([name, format]) => [name, format.seconds]));
  assert.deepEqual(seconds, {
    arrivelah: 20,
    'mtr-next-train': 10,
    'td-traffic-news': 60,
    'odpt-status': 30,
    'odpt-trains': 15,
  });
});

test('nothing about the person goes upstream', async (t) => {
  const sent = upstream(t, buses);
  const response = await ask('/live/there/boards/09023?lat=1.3&lng=103.8', {
    headers: {
      'CF-Connecting-IP': '203.0.113.7',
      'User-Agent': 'browser',
      'Accept-Language': 'en-SG',
      Referer: `${origin}/?stop=1`,
      Cookie: 'a=b',
    },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'public, max-age=20');
  assert.deepEqual((await response.json()).rows, []);
  assert.equal(sent[0].url, 'https://arrivelah2.busrouter.sg/?id=09023');
  assert.deepEqual([...sent[0].headers], []);
  assert.equal(sent[0].redirect, 'manual');
});

test('a feed that fails, moves, or says too much gives an answer that nothing keeps', async (t) => {
  let answer;
  upstream(t, () => answer());
  for (const failure of [
    () => Promise.reject(new TypeError('down')),
    () => new Response(null, { status: 500 }),
    () => Response.json({ services: [] }, { status: 203 }),
    () => new Response(null, { status: 302, headers: { Location: 'https://example.com/' } }),
    () => Response.json({ unknown: true }),
    () => new Response(`{"services":[]}${' '.repeat(270_000)}`),
  ]) {
    answer = failure;
    const response = await ask('/live/there/boards/09023');
    assert.equal(response.status, 503, String(failure));
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(response.headers.get('Retry-After'), '30');
  }
});

test('a feed is asked once more when it is busy or out of reach, and only when that is in time', async (t) => {
  const busy = (wait) => () => new Response('{}', { status: 429, headers: wait ? { 'Retry-After': wait } : {} });
  const away = () => Promise.reject(new TypeError('fetch failed'));
  const answers = [];
  const sent = upstream(t, () => answers[Math.min(sent.length, answers.length) - 1]());
  for (const [status, asked, ...list] of [
    [200, 2, busy(), buses],
    [200, 2, away, buses],
    [503, 2, busy(), busy(), buses],
    [503, 2, away, away, buses],
    [503, 1, busy('6'), buses],
    [503, 1, () => new Response(null, { status: 502 }), buses],
    [503, 1, () => new Response(null, { status: 404 }), buses],
    [503, 1, () => Response.json({}), buses],
  ]) {
    sent.length = 0;
    answers.splice(0, answers.length, ...list);
    const response = await ask('/live/there/boards/09023');
    assert.deepEqual([response.status, sent.length], [status, asked], list.map(String).join());
  }
});

test('the edge gives the same answer again, also to HEAD, and a cache that fails changes nothing', async (t) => {
  const sent = upstream(t, buses);
  const stored = new Map();
  const cache = {
    match: async (key) => stored.get(key)?.clone(),
    put: async (key, response) => void stored.set(key, response),
  };
  globalThis.caches = { default: cache };
  t.after(() => delete globalThis.caches);
  const waiting = [];
  const context = { waitUntil: (work) => waiting.push(work) };
  const path = '/live/there/boards/09023';
  const empty = await ask(path, { method: 'HEAD' }, context);
  assert.deepEqual([empty.status, await empty.text(), sent.length], [200, '', 0]);
  const first = await (await ask(`${path}?a=1`, {}, context)).text();
  await Promise.all(waiting);
  assert.deepEqual([...stored.keys()], [origin + path]);
  assert.equal(await (await ask(`${path}?a=2`, {}, context)).text(), first);
  const head = await ask(path, { method: 'HEAD' }, context);
  assert.deepEqual([head.headers.get('Cache-Control'), await head.text()], ['public, max-age=20', '']);
  assert.equal(sent.length, 1);

  cache.match = cache.put = () => Promise.reject(new Error('down'));
  assert.equal((await ask(path, {}, context)).status, 200);
  await Promise.all(waiting);
  assert.equal(sent.length, 2);
});

test('the Worker answers for the published keys, by GET and HEAD and within the limit of a client', async (t) => {
  const sent = upstream(t, buses);
  const [network, { boards }] = Object.entries(networks).find(([, feeds]) => feeds.boards?.format === 'arrivelah');
  const path = `/live/${network}/boards/`;
  const reach = (key, options, env = {}) => worker.fetch(new Request(origin + path + key, options), env);
  assert.equal((await reach('nothing')).status, 404);
  const wrong = await reach(boards.keys[0], { method: 'POST' });
  assert.deepEqual([wrong.status, wrong.headers.get('Allow')], [405, 'GET, HEAD']);
  const LIMITER = { limit: async () => ({ success: false }) };
  const limited = await reach(boards.keys[0], { headers: { 'CF-Connecting-IP': '192.0.2.1' } }, { LIMITER });
  assert.deepEqual([limited.status, limited.headers.get('Retry-After')], [429, '60']);
  assert.equal((await reach(boards.keys[0], { method: 'HEAD' })).status, 200);
  assert.equal(sent.length, 0);
  const response = await reach(boards.keys[0]);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(sent.length, 1);
});
