import type { Named, PageDirectory } from './formats.ts';

/** What one language calls everything in the directory of the page, in the order of `namedIn`, and 0 for what it has no name for. */
export type PageNames = (string | 0)[];

function* namedIn({ types, brands, transport, cities, airports }: PageDirectory): Generator<Named> {
  for (const names of Object.values(types)) yield { names };
  for (const brand of brands) {
    yield brand;
    if (brand.about) yield { names: brand.about };
  }
  yield* transport;
  yield* cities;
  for (const airport of airports) {
    yield airport;
    yield airport.city;
  }
}

/** Leaves the English names and those on the signs in the directory, and puts the others into a list for each language. */
export function splitNames(whole: PageDirectory) {
  const directory: PageDirectory = JSON.parse(JSON.stringify(whole));
  const lists = new Map<string, PageNames>();
  for (const [at, { names, local = [] }] of [...namedIn(directory)].entries())
    for (const [tag, text] of Object.entries(names)) {
      if (tag === 'en' || !names.en || local.includes(tag) || !text) continue;
      if (!lists.has(tag)) lists.set(tag, []);
      lists.get(tag)![at] = text;
      delete names[tag];
    }
  for (const [tag, list] of lists)
    lists.set(
      tag,
      Array.from(list, (text) => text ?? 0),
    );
  return { directory, lists };
}

/** Puts the names of a language back. */
export function addNames(directory: PageDirectory, tag: string, list: PageNames) {
  for (const [at, { names }] of [...namedIn(directory)].entries()) {
    const text = list[at];
    if (text) names[tag] = text;
  }
}
