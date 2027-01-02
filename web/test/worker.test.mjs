import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import worker from '../src/worker/index.ts';

const origin = 'https://atlas.harisfox.com';
const etag = '"asset-etag"';

function assets(entries = {}) {
  const calls = [];
  return {
    calls,
    async fetch(request) {
      calls.push(request);
      const { pathname } = new URL(request.url);
      if (!Object.hasOwn(entries, pathname)) return new Response(null, { status: 404 });
      const headers = { ETag: etag };
      if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers });
      return new Response(request.method === 'HEAD' ? null : entries[pathname], { headers });
    },
  };
}

for (const [path, mime] of [
  ['surge/social/chat.list', 'text/plain'],
  ['mihomo/social/chat.yaml', 'text/yaml'],
  ['catalog/services.json', 'application/json'],
  ['protected.json', 'application/json'],
  ['manifest.json', 'application/json'],
  ['contacts/hk.vcf', 'text/vcard'],
  ['networks/services/telegram.txt', 'text/plain'],
]) {
  test(`serves ${path} with GET and HEAD`, async () => {
    const route = `/latest/${path}`;
    const binding = assets({ [route]: 'artifact' });
    for (const method of ['GET', 'HEAD']) {
      const request = new Request(origin + route + '?download=1', { method });
      const response = await worker.fetch(request, { ASSETS: binding });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('Content-Type'), `${mime}; charset=utf-8`);
      assert.equal(response.headers.get('Cache-Control'), 'public, max-age=300');
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
      assert.equal(response.headers.get('ETag'), etag);
      assert.equal(response.headers.get('Link'), '</latest/NOTICE.txt>; rel="license"');
      assert.equal(await response.text(), method === 'GET' ? 'artifact' : '');
    }
    assert.deepEqual(
      binding.calls.map(({ method, url }) => [method, url]),
      [
        ['GET', origin + route + '?download=1'],
        ['HEAD', origin + route + '?download=1'],
      ],
    );
  });
}

test('preserves a conditional asset response and its cache headers', async () => {
  const binding = assets({ '/latest/manifest.json': '{}' });
  const request = new Request(origin + '/latest/manifest.json', { headers: { 'If-None-Match': etag } });
  const response = await worker.fetch(request, { ASSETS: binding });
  assert.equal(response.status, 304);
  assert.equal(response.body, null);
  assert.equal(response.headers.get('ETag'), etag);
  assert.equal(response.headers.get('Cache-Control'), 'public, max-age=300');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
});

test('keeps the hashed files of the site for good and never a miss', async () => {
  const binding = assets({ '/assets/index-abc.js': 'code' });
  const found = await worker.fetch(new Request(origin + '/assets/index-abc.js'), { ASSETS: binding });
  assert.equal(found.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
  const missing = await worker.fetch(new Request(origin + '/assets/index-old.js'), { ASSETS: binding });
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('Cache-Control'), null);
});

test('never keeps what a deployment last saw of a network', async () => {
  const observed = '/latest/catalog/transport/somewhere/status.json';
  const places = '/latest/catalog/transport/somewhere/places.json';
  const binding = assets({ [observed]: '{}', [places]: '[]' });
  const kept = async (path) =>
    (await worker.fetch(new Request(origin + path), { ASSETS: binding })).headers.get('Cache-Control');
  assert.equal(await kept(observed), 'no-store');
  assert.equal(await kept(places), 'public, max-age=300');
});

test('rejects invalid routes and traversal before fetching assets', async () => {
  const binding = assets();
  for (const path of [
    '/latest',
    '/index.html',
    '/latest/',
    '/v/012345abcdef/manifest.json',
    '/manifest.json',
    '/latest//a.list',
    '/latest/a/../manifest.json',
    '/latest/./manifest.json',
    '/latest/%2e%2E/manifest.json',
    '/latest/a%2fb.list',
    '/latest/a%5cb.list',
    '/latest/%252e%252e/manifest.json',
    '/latest/bad%zz.list',
    '/latest/%00.list',
  ]) {
    const response = await worker.fetch({ url: origin + path, method: 'GET' }, { ASSETS: binding });
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get('Content-Type'), 'text/plain; charset=utf-8');
    assert.equal(await response.text(), 'Not found');
  }
  assert.deepEqual(binding.calls, []);
});

test('returns a plain text 404 for missing assets', async () => {
  for (const method of ['GET', 'HEAD']) {
    const response = await worker.fetch(new Request(origin + '/latest/missing.json', { method }), { ASSETS: assets() });
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('Content-Type'), 'text/plain; charset=utf-8');
    assert.equal(await response.text(), method === 'GET' ? 'Not found' : '');
  }
});

test('rejects other methods before fetching assets', async () => {
  const binding = assets();
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
    const response = await worker.fetch(new Request(origin + '/latest/manifest.json', { method }), { ASSETS: binding });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('Allow'), 'GET, HEAD');
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
  }
  assert.deepEqual(binding.calls, []);
});

test('serves icons as images that cannot run anything', async () => {
  const response = await worker.fetch(new Request(origin + '/latest/icons/icbc.svg'), {
    ASSETS: assets({ '/latest/icons/icbc.svg': '<svg/>' }),
  });
  assert.equal(response.headers.get('Content-Type'), 'image/svg+xml');
  assert.match(response.headers.get('Content-Security-Policy'), /^default-src 'none'/);
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  const png = await worker.fetch(new Request(origin + '/latest/icons/keeta.png'), {
    ASSETS: assets({ '/latest/icons/keeta.png': 'png' }),
  });
  assert.equal(png.headers.get('Content-Type'), 'image/png');
  assert.equal(png.headers.get('Cache-Control'), 'public, max-age=86400');
});

test('a client over the limit waits for answers that run code and never for files', async () => {
  const keys = [];
  const LIMITER = {
    limit: async ({ key }) => {
      keys.push(key);
      return { success: false };
    },
  };
  const env = { ASSETS: assets({ '/latest/manifest.json': '{}' }), LIMITER };
  const ask = (path, address, method = 'GET') =>
    worker.fetch(new Request(origin + path, { method, headers: { 'CF-Connecting-IP': address } }), env);
  for (const [path, method] of [
    ['/ip/1.1.1.1', 'GET'],
    ['/live/somewhere/status', 'GET'],
    ['/dav/hk/', 'PROPFIND'],
    ['/.well-known/carddav', 'PROPFIND'],
  ]) {
    const response = await ask(path, '203.0.113.7', method);
    assert.equal(response.status, 429, path);
    assert.equal(response.headers.get('Retry-After'), '60');
  }
  await ask('/ip/1.1.1.1', '2001:db8:1:2:3::1');
  await ask('/ip/1.1.1.1', '2001:db8:1:2:4::9');
  assert.deepEqual(keys, [...Array(4).fill('cb007107'), '20010db800010002', '20010db800010002']);
  assert.equal((await ask('/latest/manifest.json', '203.0.113.7')).status, 200);
});

test('a limiter that fails lets a client through', async () => {
  const LIMITER = { limit: () => Promise.reject(new Error('down')) };
  const request = new Request(origin + '/ip/nothing', { headers: { 'CF-Connecting-IP': '203.0.113.7' } });
  assert.equal((await worker.fetch(request, { ASSETS: assets(), LIMITER })).status, 400);
});

test('says where to report a problem, with a date that has not passed', async () => {
  const response = await worker.fetch(new Request(origin + '/.well-known/security.txt'), { ASSETS: assets() });
  assert.equal(response.headers.get('Content-Type'), 'text/plain; charset=utf-8');
  const text = await response.text();
  assert.match(text, /^Contact: https:/m);
  assert.ok(Date.parse(/^Expires: (.*)$/m.exec(text)[1]) > Date.now());
});

test('every answer of the Worker keeps its type and stays on https', async () => {
  for (const path of ['/latest/manifest.json', '/nothing', '/.well-known/security.txt']) {
    const response = await worker.fetch(new Request(origin + path), {
      ASSETS: assets({ '/latest/manifest.json': '{}' }),
    });
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff', path);
    assert.match(response.headers.get('Strict-Transport-Security'), /^max-age=\d+$/, path);
  }
});

test('the file for models names only files that are published', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const paths = [...read('../public/llms.txt').matchAll(/\]\(https:\/\/atlas\.harisfox\.com\/(latest\/[^)]+)\)/g)];
  assert.ok(paths.length > 5);
  for (const [, path] of paths) assert.ok(existsSync(new URL(`../../dist/${path}`, import.meta.url)), path);
  assert.match(read('../public/robots.txt'), /^User-agent: \*\nContent-Signal: /m);
});
