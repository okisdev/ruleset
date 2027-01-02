import { createHash } from 'node:crypto';
import { Resvg } from '@resvg/resvg-js';
import type { Directory, Listing } from '../directory/brands.ts';
import type { Icon } from '../directory/icons.ts';
import { callerNumbers } from '../directory/phones.ts';
import type { Cards } from '../formats.ts';
import { textsOf, titleOf } from '../languages.ts';

type WithPhones = Listing & Required<Pick<Listing, 'phones'>>;

const labels = { support: '客服', outbound: '外呼', 'card-loss': '挂失' };
/** The regions whose numbers become contact cards. Numbers of other regions are published in the brand directory only. */
const regions = ['cn', 'hk'];
const size = 192;
const inset = 36;
const font = { loadSystemFonts: false };

const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 16);
const escape = (value: string) => value.replace(/[\\,;]/g, '\\$&');

/** Renders an svg at the size of the photo; a png keeps its own pixels. */
function picture(content: string | Buffer, room: number) {
  if (typeof content !== 'string') {
    const [width, height] = [content.readUInt32BE(16), content.readUInt32BE(20)];
    return { width, height, scale: room / Math.max(width, height), png: content };
  }
  const [, , width, height] = /viewBox=["']([^"']+)["']/
    .exec(content)![1]
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const scale = room / Math.max(width, height);
  const png = new Resvg(content, { font, fitTo: { mode: 'width', value: Math.round(width * scale) } }).render().asPng();
  return { width, height, scale, png };
}

function photo(content: string | Buffer) {
  const { width, height, scale, png } = picture(content, size - inset * 2);
  const [w, h] = [width * scale, height * scale];
  const avatar =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="#fff"/>` +
    `<image x="${(size - w) / 2}" y="${(size - h) / 2}" width="${w}" height="${h}" href="data:image/png;base64,${png.toString('base64')}"/></svg>`;
  return new Resvg(avatar, { font }).render().asPng().toString('base64');
}

/** vCard lines hold at most 75 octets and must not split a character. */
function fold(line: string) {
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

/** The UID prefix is frozen: phones match an imported card by it, so another one would duplicate every contact. */
function card(brand: WithPhones, image?: string) {
  const title = titleOf(brand, 'zh-Hans');
  const name = escape(title);
  const { en, 'zh-Hant': traditional } = brand.names;
  const others = textsOf({ names: { 'zh-Hant': traditional, en } }).filter((other) => other !== title);
  const numbers = brand.phones
    .filter(({ region }) => regions.includes(region))
    .flatMap((phone) =>
      callerNumbers(phone).map((number) => ({
        number,
        label: phone.use.map((use) => labels[use]).join('、'),
      })),
    );
  return [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `UID:ruleset-${brand.id}`,
    'N:;;;;',
    `FN:${name}`,
    `ORG:${name}`,
    ...(others.length ? [`NICKNAME:${others.map(escape).join(',')}`] : []),
    'X-ABShowAs:COMPANY',
    ...numbers.flatMap(({ number, label }, index) => [
      `item${index + 1}.TEL:${number}`,
      `item${index + 1}.X-ABLabel:${label}`,
    ]),
    ...(image ? [`PHOTO;ENCODING=b;TYPE=PNG:${image}`] : []),
    'END:VCARD',
    '',
  ]
    .map(fold)
    .join('\r\n');
}

export function renderContacts({ brands, icons }: Pick<Directory, 'brands' | 'icons'>) {
  const images = new Map<Icon, string>();
  const cards = brands
    .filter((brand): brand is WithPhones => brand.phones?.some(({ region }) => regions.includes(region)) ?? false)
    .map((brand) => {
      const icon = icons.get(brand.id);
      if (icon && !images.has(icon)) images.set(icon, photo(icon.content));
      const text = card(brand, icon && images.get(icon));
      return {
        id: brand.id,
        etag: hash(text),
        regions: [...new Set(brand.phones.map(({ region }) => region))],
        card: text,
      };
    });
  const files = new Map<string, string>();
  const books: Cards['books'] = {};
  for (const book of ['all', ...regions]) {
    const members = cards.filter((member) => book === 'all' || member.regions.includes(book));
    files.set(`contacts/${book}.vcf`, members.map((member) => member.card).join(''));
    books[book] = {
      ctag: hash(members.map(({ id, etag }) => `${id} ${etag}`).join('\n')),
      ids: members.map(({ id }) => id),
    };
  }
  files.set(
    'contacts/cards.json',
    JSON.stringify({
      books,
      cards: Object.fromEntries(cards.map(({ id, etag, card }) => [id, { etag, card }])),
    } satisfies Cards) + '\n',
  );
  return files;
}
