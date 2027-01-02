import { existsSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { replace } from '@okisdev/foundation/node';
import { loadSource } from '../load.ts';
import { cache, data } from '../paths.ts';
import { adapters, handKept } from '../transport/adapters/index.ts';
import { loadIdentities, saveIdentities } from '../transport/identity.ts';
import { accept, rename, resolveDraft, type Review } from '../transport/import.ts';
import { knownTo } from '../transport/load.ts';
import {
  type Archive,
  archiveFile,
  kept,
  networkIds,
  packExtract,
  readManifest,
  readPlaces,
  readRelease,
  type Release,
  restoreExtract,
  writeNetwork,
} from '../transport/store.ts';
import { countsOf, losses, validate } from '../transport/validate.ts';

export interface Options {
  /** Give what matches no entity its identifier. Only after a person read `review.tsv`. */
  accept?: boolean;
  /** Take a release that lost a part. Only after a person checked why. */
  shrink?: boolean;
  folder?: string;
}

/** What a release has that no entity of the network stands for. A person reads it before anything gets an identifier. */
export class Unmatched extends Error {
  constructor(id: string, file: string, review: Review[]) {
    const names = review.slice(0, 20).map(({ claim: { kind, name } }) => `${kind} ${name}`);
    super(
      `${id}: ${review.length} entities match nothing for certain: ${names.join(', ')}. Read ${file}, then run again with --accept.`,
    );
  }
}

/** The folder with the extract, from the release that holds it when this machine has none. */
export async function openExtract(id: string) {
  const folder = join(cache, 'transport', id);
  if (existsSync(folder) && readdirSync(folder).length) return folder;
  const part = `${folder}.part`;
  rmSync(part, { recursive: true, force: true });
  await restoreExtract(id, part);
  rmSync(folder, { recursive: true, force: true });
  renameSync(part, folder);
  return folder;
}

/** Turns the extracts of a network into what `data/generated/transport/` stores, or changes nothing at all. */
export async function refreshTransport(id: string, options: Options = {}, source = loadSource(data)) {
  const manifest = readManifest(id);
  const adapter = adapters[manifest.adapter];
  if (!adapter) throw new Error(`${id}: no adapter is called ${manifest.adapter}`);
  const directory = {
    brands: source.directory.brands,
    stations: source.stations.all,
    cities: source.subjects.cities,
  };
  const own = handKept.has(manifest.adapter);
  const folder = options.folder ?? (own ? join(kept, id) : await openExtract(id));
  const draft = adapter(id, folder, directory);
  const identities = loadIdentities(join(kept, id));
  const resolved = resolveDraft(draft, identities);
  const review = join(kept, id, 'review.tsv');
  if (resolved.review.length && !options.accept) {
    await replace(
      review,
      [
        'reason\tkind\toperators\tname\tcodes\tproposal\tcandidates',
        ...resolved.review.map(({ reason, claim, proposal, candidates }) =>
          [
            reason,
            claim.kind,
            claim.operators.join(' '),
            claim.name,
            claim.codes.map(({ scheme, value }) => `${scheme}:${value}`).join(' '),
            proposal,
            candidates.join(' '),
          ].join('\t'),
        ),
        '',
      ].join('\n'),
    );
    throw new Unmatched(id, review, resolved.review);
  }
  const others = networkIds()
    .filter((other) => other !== id)
    .flatMap((other) => readPlaces(other).map((place) => place.id));
  const version = Object.values(draft.versions)[0]?.version ?? '';
  const { ids, identities: rows } = resolved.review.length
    ? accept(resolved, manifest.regions[0], version, new Set(directory.stations.map((station) => station.id)))
    : resolved;
  const network = rename(draft, ids, rows);
  const errors = validate(network, {
    ...knownTo(id, directory, others),
    identities: new Set(rows.map((row) => row.id)),
  });
  const counts = countsOf(network);
  if (!options.shrink) errors.push(...losses(readRelease(id)?.counts ?? {}, counts).map((text) => `${id}: ${text}`));
  if (errors.length) throw new Error([...errors.slice(0, 60), `${errors.length} errors`].join('\n'));
  const before = readRelease(id)?.archives.release;
  const archives = writeNetwork(network, counts, own ? undefined : packExtract(folder));
  saveIdentities(join(kept, id), rows);
  rmSync(review, { force: true });
  return {
    counts,
    changes: resolved.changes,
    created: resolved.review.length,
    ...(archives.release === before || !Object.keys(archives.files).length ? {} : { archives }),
  };
}

/** The command that puts what the repository only names where a build can find it. */
export const publishCommand = (id: string, { release, files }: Release['archives']) =>
  [
    `folder=$(mktemp -d)`,
    ...Object.entries(files).map(
      ([name, sha256]) => `cp ${archiveFile(id, name as Archive, sha256)} "$folder/${name}.jsonl.gz"`,
    ),
    `gh release create ${release} "$folder"/*.jsonl.gz --latest=false --title ${release} --notes "Track and extracts that data/generated/transport/${id}/release.json names. The sources and terms are in data/transport/${id}/network.json."`,
  ].join(' && ');

/** Refreshes a network and prints what came of it. */
export async function runTransport(id: string, options?: Options) {
  const { counts, changes, created, archives } = await refreshTransport(id, options);
  for (const change of changes) console.log(change);
  console.log(`${id}: ${created} new, ${JSON.stringify(counts)}`);
  if (archives) console.log(`Before the commit, run: ${publishCommand(id, archives)}`);
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { accept: { type: 'boolean' }, shrink: { type: 'boolean' }, from: { type: 'string' } },
  });
  try {
    for (const id of positionals.length ? positionals : networkIds())
      await runTransport(id, { ...values, folder: values.from });
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
