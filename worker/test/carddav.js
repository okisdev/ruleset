import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../src/index.ts';

const origin = 'https://ruleset.harisfox.com';
const card = 'BEGIN:VCARD\r\nFN:A & B\r\nEND:VCARD\r\n';
const data = JSON.stringify({
  books: { all: { ctag: 'c-all', ids: ['icbc', 'hsbc-hk'] }, hk: { ctag: 'c-hk', ids: ['hsbc-hk'] } },
  cards: { icbc: { etag: 'e1', card }, 'hsbc-hk': { etag: 'e2', card } },
});
const env = { ASSETS: { fetch: async ({ url }) => (url === `${origin}/latest/contacts/cards.json` ? new Response(data) : new Response(null, { status: 404 })) } };
const send = (path, method, body, headers) => worker.fetch(new Request(origin + path, { method, body, headers }), env);

test('discovery leads from the well known path to an address book', async () => {
  const start = await send('/.well-known/carddav', 'PROPFIND');
  assert.equal(start.status, 301);
  assert.equal(start.headers.get('Location'), '/dav/all/');
  const home = await send('/dav/hk/', 'PROPFIND', '<A:propfind xmlns:A="DAV:"><A:prop><A:current-user-principal/><B:addressbook-home-set xmlns:B="urn:ietf:params:xml:ns:carddav"/><A:quota/></A:prop></A:propfind>', { Depth: '0' });
  assert.equal(home.status, 207);
  assert.match(home.headers.get('DAV'), /addressbook/);
  const xml = await home.text();
  assert.match(xml, /<c:addressbook-home-set><d:href>\/dav\/hk\/<\/d:href>/);
  assert.match(xml, /<quota xmlns="DAV:"\/><\/d:prop><d:status>HTTP\/1.1 404/);
  assert.doesNotMatch(xml, /\/contacts\//);
});

test('a book lists its own cards with their versions', async () => {
  const body = '<propfind xmlns="DAV:"><prop><getetag/><resourcetype/></prop></propfind>';
  const xml = await (await send('/dav/hk/contacts/', 'PROPFIND', body, { Depth: '1' })).text();
  assert.match(xml, /<d:href>\/dav\/hk\/contacts\/hsbc-hk\.vcf<\/d:href>.*"e2"/);
  assert.doesNotMatch(xml, /icbc/);
  const all = await (await send('/dav/all/contacts/', 'PROPFIND', undefined, { Depth: '0' })).text();
  assert.match(all, /<s:getctag>"c-all"<\/s:getctag>/);
});

test('reports return card data and mark missing cards', async () => {
  const prop = '<D:prop><D:getetag/><C:address-data/></D:prop>';
  const wrap = (name, rest) => `<C:${name} xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:carddav">${prop}${rest}</C:${name}>`;
  const some = await (await send('/dav/hk/contacts/', 'REPORT', wrap('addressbook-multiget', '<D:href>/dav/hk/contacts/hsbc-hk.vcf</D:href><D:href>/dav/hk/contacts/icbc.vcf</D:href>'))).text();
  assert.match(some, /<c:address-data>BEGIN:VCARD&#13;\nFN:A &amp; B&#13;/);
  assert.match(some, /icbc\.vcf<\/d:href><d:status>HTTP\/1.1 404/);
  const every = await (await send('/dav/all/contacts/', 'REPORT', wrap('addressbook-query', '<C:filter/>'))).text();
  assert.equal(every.match(/<c:address-data>/g).length, 2);
  assert.equal((await send('/dav/all/contacts/', 'REPORT', '<D:sync-collection xmlns:D="DAV:"/>')).status, 403);
});

test('cards can be read but never changed', async () => {
  const response = await send('/dav/hk/contacts/hsbc-hk.vcf', 'GET');
  assert.equal(await response.text(), card);
  assert.equal((await send('/dav/hk/contacts/hsbc-hk.vcf', 'GET', undefined, { 'If-None-Match': '"e2"' })).status, 304);
  for (const method of ['PUT', 'DELETE', 'MKCOL', 'PROPPATCH']) assert.equal((await send('/dav/hk/contacts/hsbc-hk.vcf', method)).status, 403);
  for (const path of ['/dav/fr/', '/dav/constructor/', '/dav/hk/contacts/icbc.vcf']) assert.equal((await send(path, 'PROPFIND')).status, 404);
});
