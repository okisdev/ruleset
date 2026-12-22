interface Book {
  ctag: string;
  ids: string[];
}

interface Directory {
  books: Record<string, Book>;
  cards: Record<string, { etag: string; card: string }>;
}

interface Property {
  namespace: string;
  name: string;
}

type Properties = Record<string, string>;

const DAV = 'DAV:';
const CARDDAV = 'urn:ietf:params:xml:ns:carddav';
const CALENDARSERVER = 'http://calendarserver.org/ns/';
const MAX_BODY = 1024 * 1024;
const TITLES: Record<string, string> = { all: '品牌号码', cn: '品牌号码 内地', hk: '品牌号码 香港' };

const escapeXml = (value: string) =>
  value.replace(/[&<>"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]!);
const unescapeXml = (value: string) =>
  value.replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[name]!);
const key = (namespace: string, name: string) => `${namespace} ${name}`;

function reply(status: number, body: string | null = null, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { DAV: '1, 3, addressbook', ...headers } });
}

function multistatus(responses: string[]): Response {
  return reply(
    207,
    `<?xml version="1.0" encoding="utf-8"?>\n<d:multistatus xmlns:d="DAV:" xmlns:c="${CARDDAV}" xmlns:s="${CALENDARSERVER}">${responses.join('')}</d:multistatus>`,
    { 'Content-Type': 'application/xml; charset=utf-8' },
  );
}

/** The properties named inside the first `prop` element, or undefined when the client wants all of them. */
function requestedProperties(xml: string): Property[] | undefined {
  const prop = /<(?:[\w.-]+:)?prop(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?prop\s*>/.exec(xml);
  if (!prop) return undefined;
  const namespaces = new Map<string, string>();
  for (const [, prefix = '', , value] of xml.matchAll(/\sxmlns(?::([\w.-]+))?\s*=\s*(["'])(.*?)\2/g)) namespaces.set(prefix, unescapeXml(value));
  return [...prop[1].matchAll(/<(?:([\w.-]+):)?([\w.-]+)([^>]*)>/g)].map(([, prefix = '', name, attributes]) => {
    const own = prefix === '' ? /\sxmlns\s*=\s*(["'])(.*?)\1/.exec(attributes) : null;
    return { namespace: own ? unescapeXml(own[2]) : (namespaces.get(prefix) ?? ''), name };
  });
}

function describe(href: string, properties: Properties, requested: Property[] | undefined): string {
  const found: string[] = [];
  const missing: string[] = [];
  if (!requested) found.push(...Object.entries(properties).filter(([name]) => name !== key(CARDDAV, 'address-data')).map(([, value]) => value));
  for (const { namespace, name } of requested ?? []) {
    const value = properties[key(namespace, name)];
    if (value === undefined) missing.push(`<${name} xmlns="${escapeXml(namespace)}"/>`);
    else found.push(value);
  }
  const propstat = (values: string[], status: string) =>
    values.length ? `<d:propstat><d:prop>${values.join('')}</d:prop><d:status>HTTP/1.1 ${status}</d:status></d:propstat>` : '';
  return `<d:response><d:href>${href}</d:href>${propstat(found, '200 OK')}${propstat(missing, '404 Not Found')}</d:response>`;
}

const PRIVILEGES = '<d:current-user-privilege-set><d:privilege><d:read/></d:privilege></d:current-user-privilege-set>';

function homeProperties(book: string): Properties {
  const home = `<d:href>/dav/${book}/</d:href>`;
  return {
    [key(DAV, 'resourcetype')]: '<d:resourcetype><d:collection/><d:principal/></d:resourcetype>',
    [key(DAV, 'displayname')]: `<d:displayname>${TITLES[book] ?? book}</d:displayname>`,
    [key(DAV, 'current-user-principal')]: `<d:current-user-principal>${home}</d:current-user-principal>`,
    [key(DAV, 'principal-URL')]: `<d:principal-URL>${home}</d:principal-URL>`,
    [key(DAV, 'current-user-privilege-set')]: PRIVILEGES,
    [key(CARDDAV, 'addressbook-home-set')]: `<c:addressbook-home-set>${home}</c:addressbook-home-set>`,
  };
}

function bookProperties(book: string, { ctag }: Book): Properties {
  return {
    [key(DAV, 'resourcetype')]: '<d:resourcetype><d:collection/><c:addressbook/></d:resourcetype>',
    [key(DAV, 'displayname')]: `<d:displayname>${TITLES[book] ?? book}</d:displayname>`,
    [key(DAV, 'current-user-principal')]: `<d:current-user-principal><d:href>/dav/${book}/</d:href></d:current-user-principal>`,
    [key(DAV, 'current-user-privilege-set')]: PRIVILEGES,
    [key(DAV, 'supported-report-set')]:
      '<d:supported-report-set><d:supported-report><d:report><c:addressbook-multiget/></d:report></d:supported-report><d:supported-report><d:report><c:addressbook-query/></d:report></d:supported-report></d:supported-report-set>',
    [key(CARDDAV, 'supported-address-data')]:
      '<c:supported-address-data><c:address-data-type content-type="text/vcard" version="3.0"/></c:supported-address-data>',
    [key(CALENDARSERVER, 'getctag')]: `<s:getctag>"${ctag}"</s:getctag>`,
  };
}

function cardProperties({ etag, card }: { etag: string; card: string }): Properties {
  return {
    [key(DAV, 'resourcetype')]: '<d:resourcetype/>',
    [key(DAV, 'getetag')]: `<d:getetag>"${etag}"</d:getetag>`,
    [key(DAV, 'getcontenttype')]: '<d:getcontenttype>text/vcard; charset=utf-8</d:getcontenttype>',
    [key(CARDDAV, 'address-data')]: `<c:address-data>${escapeXml(card).replace(/\r/g, '&#13;')}</c:address-data>`,
  };
}

export function isContactsPath(url: string): boolean {
  const { pathname } = new URL(url);
  return pathname === '/.well-known/carddav' || pathname === '/dav' || pathname.startsWith('/dav/');
}

/** A read only CardDAV server over the published cards. Each book has its own principal, so an account subscribes to one region. */
export async function handleContacts(request: Request, assets: { fetch(request: Request): Promise<Response> }): Promise<Response> {
  const { method } = request;
  const { origin, pathname } = new URL(request.url);
  if (pathname === '/.well-known/carddav' || pathname === '/dav' || pathname === '/dav/') return reply(301, null, { Location: '/dav/all/' });
  const allow = 'OPTIONS, GET, HEAD, PROPFIND, REPORT';
  if (method === 'OPTIONS') return reply(200, null, { Allow: allow });
  if (!allow.split(', ').includes(method)) return reply(403, 'Read only');

  const route = /^\/dav\/([a-z]+)(?:\/(contacts)(?:\/(?:([a-z0-9-]+)\.vcf)?)?)?\/?$/.exec(pathname);
  if (!route) return reply(404, 'Not found');
  const [, name, collection, id] = route;
  const asset = await assets.fetch(new Request(`${origin}/latest/contacts/cards.json`));
  if (!asset.ok) return reply(503, 'Contacts are unavailable');
  const { books, cards } = await asset.json<Directory>();
  if (!Object.hasOwn(books, name)) return reply(404, 'Not found');
  const book = books[name];
  const members = new Set(book.ids);
  if (id !== undefined && !members.has(id)) return reply(404, 'Not found');
  const cardHref = (card: string) => `/dav/${name}/contacts/${card}.vcf`;

  if (method === 'GET' || method === 'HEAD') {
    if (id === undefined) return reply(405, null, { Allow: 'OPTIONS, PROPFIND, REPORT' });
    const { etag, card } = cards[id];
    const headers = { ETag: `"${etag}"`, 'Content-Type': 'text/vcard; charset=utf-8' };
    if (request.headers.get('If-None-Match') === `"${etag}"`) return reply(304, null, headers);
    return reply(200, method === 'HEAD' ? null : card, headers);
  }

  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BODY) return reply(413, 'Request is too large');
  const xml = await request.text();
  if (xml.length > MAX_BODY) return reply(413, 'Request is too large');
  const requested = requestedProperties(xml);

  if (method === 'REPORT') {
    if (!collection || id !== undefined) return reply(403, 'Reports run on the address book');
    if (/<(?:[\w.-]+:)?addressbook-query[\s>]/.test(xml)) {
      return multistatus(book.ids.map((card) => describe(cardHref(card), cardProperties(cards[card]), requested)));
    }
    if (!/<(?:[\w.-]+:)?addressbook-multiget[\s>]/.test(xml)) return reply(403, 'Unsupported report');
    const hrefs = [...xml.matchAll(/<(?:[\w.-]+:)?href(?:\s[^>]*)?>\s*([^<]*?)\s*<\//g)].map(([, href]) => unescapeXml(href));
    return multistatus([...new Set(hrefs)].map((href) => {
      const card = book.ids.find((candidate) => href === cardHref(candidate) || href === origin + cardHref(candidate));
      return card === undefined
        ? `<d:response><d:href>${escapeXml(href)}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>`
        : describe(cardHref(card), cardProperties(cards[card]), requested);
    }));
  }

  if (id !== undefined) return multistatus([describe(cardHref(id), cardProperties(cards[id]), requested)]);
  const deep = request.headers.get('Depth') !== '0';
  const addressBook = describe(`/dav/${name}/contacts/`, bookProperties(name, book), requested);
  if (!collection) return multistatus([describe(`/dav/${name}/`, homeProperties(name), requested), ...(deep ? [addressBook] : [])]);
  return multistatus([addressBook, ...(deep ? book.ids.map((card) => describe(cardHref(card), cardProperties(cards[card]), requested)) : [])]);
}
