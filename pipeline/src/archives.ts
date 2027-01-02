import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { downloadTo } from './download.ts';

const releases = 'https://github.com/okisdev/atlas/releases/download';

export const digest = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');

/** A file that a digest in `data/` pins, from the cache or the release that holds it. */
export async function openPinned({
  release,
  asset,
  file,
  sha256,
}: {
  release: string;
  asset: string;
  file: string;
  sha256: string;
}) {
  let content = existsSync(file) ? readFileSync(file) : undefined;
  if (!content || digest(content) !== sha256) {
    await downloadTo(`${releases}/${release}/${asset}`, file, sha256);
    content = readFileSync(file);
  }
  return content;
}
export function saveTo(file: string, content: Uint8Array) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** One line for each part: its name and its content, so that a reader parses only what it needs. */
export function pack(parts: Iterable<[name: string, text: string]>) {
  const lines: Buffer[] = [];
  for (const [name, text] of parts) lines.push(Buffer.from(`${JSON.stringify(name)}\t${text}\n`));
  const content = gzipSync(Buffer.concat(lines), { level: 9 });
  content[9] = 255;
  return content;
}
export function unpack(content: Uint8Array) {
  const all = gunzipSync(content);
  const parts = new Map<string, Buffer>();
  for (let start = 0; start < all.length;) {
    const end = all.indexOf(10, start);
    const tab = all.indexOf(9, start);
    if (end < 0 || tab < 0 || tab > end) throw new Error('Not an archive');
    parts.set(JSON.parse(all.toString('utf8', start, tab)), all.subarray(tab + 1, end));
    start = end + 1;
  }
  return parts;
}
