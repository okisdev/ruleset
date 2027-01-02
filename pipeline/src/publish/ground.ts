import { join } from 'node:path';
import { openPinned } from '../archives.ts';
import { cache } from '../paths.ts';
import { streets } from '../tile-archive.ts';

/** The street map that the Worker serves from its assets, in parts that it can read one at a time. */
export async function groundFiles() {
  const { release, digest: sha256, bytes, chunk, file } = streets;
  const archive = await openPinned({
    release,
    asset: 'streets.pmtiles',
    file: join(cache, `streets-${sha256}.pmtiles`),
    sha256,
  });
  if (archive.length !== bytes) throw new Error('The street map has another size than its key');
  const files = new Map<string, Buffer>();
  for (let start = 0; start < bytes; start += chunk)
    files.set(file(start / chunk), archive.subarray(start, start + chunk));
  return files;
}
