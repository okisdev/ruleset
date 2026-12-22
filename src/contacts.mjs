import { createHash } from 'node:crypto';
import { Resvg } from '@resvg/resvg-js';
import { callerNumbers } from './facets/phones.mjs';

const labels = { support: '客服', outbound: '外呼', 'card-loss': '挂失' };
const size = 192;
const inset = 36;
const font = { loadSystemFonts: false };

const hash = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16);
const escape = (value) => value.replace(/[\\,;]/g, '\\$&');

/** Renders an svg at the size of the photo; a png keeps its own pixels. */
function picture(content, room) {
  if (Buffer.isBuffer(content)) {
    const [width, height] = [content.readUInt32BE(16), content.readUInt32BE(20)];
    return { width, height, scale: room / Math.max(width, height), png: content };
  }
  const [x, y, width, height] = /viewBox=["']([^"']+)["']/.exec(content)[1].trim().split(/[\s,]+/).map(Number);
  const scale = room / Math.max(width, height);
  const png = new Resvg(content, { font, fitTo: { mode: 'width', value: Math.round(width * scale) } }).render().asPng();
  return { width, height, scale, png };
}

function photo(content) {
  const { width, height, scale, png } = picture(content, size - inset * 2);
  const [w, h] = [width * scale, height * scale];
  const avatar = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="#fff"/>`
    + `<image x="${(size - w) / 2}" y="${(size - h) / 2}" width="${w}" height="${h}" href="data:image/png;base64,${png.toString('base64')}"/></svg>`;
  return new Resvg(avatar, { font }).render().asPng().toString('base64');
}

/** vCard lines hold at most 75 octets and must not split a character. */
function fold(line) {
  const lines = [''];
  let octets = 0;
  for (const character of line) {
    const length = Buffer.byteLength(character);
    if (octets + length > 75) {
      lines.push(' ');
      octets = 1;
    }
    lines[lines.length - 1] += character;
    octets += length;
  }
  return lines.join('\r\n');
}

function card(brand, image) {
  const name = escape(brand.zh);
  const others = [...new Set([brand.zhHant, brand.name])].filter((other) => other !== brand.zh);
  const numbers = brand.phones.flatMap((phone) => callerNumbers(phone).map((number) => ({
    number, label: phone.use.map((use) => labels[use]).join('、'),
  })));
  return [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `UID:ruleset-${brand.id}`,
    'N:;;;;',
    `FN:${name}`,
    `ORG:${name}`,
    ...(others.length ? [`NICKNAME:${others.map(escape).join(',')}`] : []),
    'X-ABShowAs:COMPANY',
    ...numbers.flatMap(({ number, label }, index) => [`item${index + 1}.TEL:${number}`, `item${index + 1}.X-ABLabel:${label}`]),
    ...(image ? [`PHOTO;ENCODING=b;TYPE=PNG:${image}`] : []),
    'END:VCARD',
    '',
  ].map(fold).join('\r\n');
}

export function renderContacts({ directory, icons }) {
  const images = new Map();
  const cards = directory.brands.filter(({ phones }) => phones).map((brand) => {
    const icon = icons.get(brand.id);
    if (icon && !images.has(icon)) images.set(icon, photo(icon.content));
    const text = card(brand, images.get(icon));
    return { id: brand.id, etag: hash(text), regions: [...new Set(brand.phones.map(({ region }) => region))], card: text };
  });
  const files = new Map();
  const books = {};
  for (const book of ['all', ...new Set(cards.flatMap(({ regions }) => regions))].sort()) {
    const members = cards.filter(({ regions }) => book === 'all' || regions.includes(book));
    files.set(`contacts/${book}.vcf`, members.map((member) => member.card).join(''));
    books[book] = { ctag: hash(members.map(({ id, etag }) => `${id} ${etag}`).join('\n')), ids: members.map(({ id }) => id) };
  }
  files.set('contacts/cards.json', JSON.stringify({
    books, cards: Object.fromEntries(cards.map(({ id, etag, card }) => [id, { etag, card }])),
  }) + '\n');
  return files;
}
