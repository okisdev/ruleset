import { constants, cpSync, renameSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { program } from '@okisdev/foundation/node';
import { digest } from '../archives.ts';
import { packExtract, readRelease } from '../transport/store.ts';
import { addTimetable } from './cn-rail.ts';
import { openExtract, runTransport, Unmatched } from './transport.ts';

/** Brings the copy of the extract that `open` makes up to date, or leaves it closed when its source has nothing new. */
type Extractor = (open: () => Promise<string>, args: string[]) => Promise<void>;

const script =
  (name: string): Extractor =>
  async (open, args) => {
    const path = fileURLToPath(new URL(`../../extract/${name}`, import.meta.url));
    const done = await program('uv', ['run', path, ...args, '--folder', await open()], {
      within: 20 * 60_000,
      limit: 1024 * 1024,
    });
    console.log(done.text());
  };

/** The networks whose sources publish often enough for a check on every day. */
export const extractors: Record<string, Extractor> = {
  'cn-rail': addTimetable,
  'hk-transit': script('hongkong/release.py'),
  'jp-rail': script('japan/release.py'),
};

/** Takes what an extractor made only as a whole, and keeps the stored network when a person has to name something new. */
export async function renew(
  id: string,
  extract: (open: () => Promise<string>) => Promise<void>,
  refresh: () => Promise<void>,
) {
  const copies: [folder: string, stage: string][] = [];
  try {
    await extract(async () => {
      const folder = await openExtract(id);
      const stage = `${folder}.next`;
      copies.push([folder, stage]);
      rmSync(stage, { recursive: true, force: true });
      cpSync(folder, stage, { recursive: true, mode: constants.COPYFILE_FICLONE });
      return stage;
    });
    const [copy] = copies;
    const same = !copy || digest(packExtract(copy[1])) === readRelease(id)?.archives.files.extract;
    if (copy) {
      rmSync(copy[0], { recursive: true, force: true });
      renameSync(copy[1], copy[0]);
    }
    if (same) {
      console.log(`${id} is current.`);
      return;
    }
  } finally {
    for (const [, stage] of copies) rmSync(stage, { recursive: true, force: true });
  }
  try {
    await refresh();
  } catch (error) {
    if (!(error instanceof Unmatched)) throw error;
    const text = `${id} keeps the release it has. ${error.message}`;
    console.warn(process.env.GITHUB_ACTIONS ? `::warning title=${id}::${text}` : text);
  }
}

if (import.meta.main) {
  const [id, ...args] = process.argv.slice(2);
  try {
    const extract = Object.hasOwn(extractors, id ?? '') ? extractors[id] : undefined;
    if (!extract) throw new Error(`Name one of ${Object.keys(extractors).join(', ')}`);
    await renew(
      id,
      (open) => extract(open, args),
      () => runTransport(id),
    );
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
