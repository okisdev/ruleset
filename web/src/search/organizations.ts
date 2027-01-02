import type { OrganizationKind, OrganizationNames } from 'atlas-pipeline/formats';
import { textsOf } from 'atlas-pipeline/languages';
import { ORGANIZATIONS } from '../page/kinds.ts';
import { type Hit, INSIDE, START, WHOLE, WORD } from './hit.ts';
import { isHan, marked, plain, wordsOf } from './text.ts';

const MOST = 8;
/** What the best known one weighs next to a brand that is in as many places. */
const FAMOUS = 30;

/** The words of a name in one order, so that `tokyo university` is The University of Tokyo. */
const essence = (tokens: string[]) =>
  tokens
    .filter((token) => !/^(the|of|and|at|de)$/.test(token))
    .sort()
    .join(' ');

interface Entry {
  organization: OrganizationNames;
  names: string[];
  aliases: string[];
  words: string[];
  essences: string[];
  weight: number;
}
const read = new WeakMap<OrganizationNames[], Entry[]>();
function entriesOf(list: OrganizationNames[]) {
  let entries = read.get(list);
  if (!entries) {
    entries = list.flatMap((organization, index) => {
      /* A brand of the directory stands for it. */
      if (organization.brand) return [];
      const { aliases = [] } = organization;
      const names = textsOf(organization).map(plain);
      const others = aliases.map(plain);
      const words = [...names, ...others].flatMap(wordsOf);
      const essences = names.map((name) => essence(wordsOf(name)));
      return { organization, names, aliases: others, words, essences, weight: FAMOUS * (1 - index / list.length) };
    });
    read.set(list, entries);
  }
  return entries;
}

/** Whether a text is long enough to be a name, so that the file is not read for the first letter. */
export const isNamed = (text: string) =>
  text.length >= (isHan(text.trim()) ? 2 : 3) && /\p{L}/u.test(text) && !text.includes(':');

/** Finds organizations by their names, short names and domains, the best known first. */
export function organizationHits(kind: OrganizationKind, list: OrganizationNames[], text: string): Hit[] {
  const query = plain(text.trim()).replace(/\s+/g, ' ');
  const tokens = wordsOf(query);
  if (!tokens.length) return [];
  const host = /^[a-z\d-]+(\.[a-z\d-]+)+$/.test(query) ? query.replace(/^www\./, '') : undefined;
  const sense = tokens.length > 1 ? essence(tokens) : undefined;
  const hits: Hit[] = [];
  for (const { organization, names, aliases, words, essences, weight } of entriesOf(list)) {
    const { id, region, domains = [] } = organization;
    /* `ethz` is how people know `ethz.ch`. */
    const domain = domains.find((own) =>
      host ? own.startsWith(host) || host.endsWith(`.${own}`) : own.startsWith(`${query}.`),
    );
    const alias = aliases.findIndex((name) => name === query);
    const whole = names.includes(query) || alias >= 0 || (sense && essences.includes(sense));
    const fit =
      whole || (host && domain === host) || (domain && host?.endsWith(`.${domain}`))
        ? WHOLE
        : domain || names.some((name) => name.startsWith(query))
          ? START
          : tokens.every((token) => words.some((word) => word.startsWith(token)))
            ? WORD
            : isHan(query) && names.some((name) => name.includes(query))
              ? INSIDE
              : undefined;
    if (fit === undefined) continue;
    const shown = domain ?? (alias >= 0 ? organization.aliases![alias] : undefined);
    hits.push({
      key: `${kind} ${id}`,
      to: { place: region, [ORGANIZATIONS.find((set) => set.kind === kind)!.part]: id },
      subject: { organization, kind },
      fit,
      weight,
      ...(shown ? { evidence: marked(shown, 0, Math.min(shown.length, query.length)) } : {}),
    });
  }
  return hits.sort((a, b) => a.fit - b.fit || b.weight - a.weight).slice(0, MOST);
}
