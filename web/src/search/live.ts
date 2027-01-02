import type {
  OrganizationKind,
  OrganizationNames,
  PageBrand as Brand,
  PageDirectory as Directory,
  StationNames,
} from 'atlas-pipeline/formats';
import type { TransportName } from 'atlas-pipeline/transport/model';
import { readAddress, readSpans } from '../lookup/address.ts';
import { originOf, readNumbers } from '../lookup/numbers.ts';
import { addressOf, type Holder, holderAt, holdersIn, type ReadTable, type Share } from '../lookup/tables.ts';
import { territoryOf } from '../page/directory.ts';
import { ORGANIZATIONS } from '../page/kinds.ts';
import { type Hit, START, WHOLE, WORD } from './hit.ts';
import { brandKey, brandRoute, placeKey } from './names.ts';
import { isNamed, organizationHits } from './organizations.ts';
import type { Entry } from './read.ts';
import { shardsIn, stationHits } from './stations.ts';
import { marked } from './text.ts';
import { nameShards, numberedIn, transportHits } from './transport.ts';

export interface Files {
  /** The ID of the open network. */
  network?: string;
  readTable: ReadTable;
  readNumberTable: ReadTable;
  institutionsAt: (place: string) => Promise<Entry[]>;
  organizationNames: (kind: OrganizationKind) => Promise<OrganizationNames[]>;
  stationNames: (shard: string) => Promise<StationNames[]>;
  transportNames: (shard: string) => Promise<TransportName[]>;
  tripHits: (network: string, text: string) => Promise<Hit[]>;
}
/** What a file has to say about the text. A span over too many files is `wide`. */
export type Live = Hit[] | 'wide';

const NOBODY: Holder = { country: null, asn: null, network: null, kind: null, carrier: null, service: null };
const NETWORKS = 20;
const INSTITUTIONS = 10;
/** From here on the digits stand for one number, and not for all that start like it. */
const WRITTEN = 10;

/** One share for each network, at the place where it has the most addresses there. */
function byNetwork(shares: Share[]): Share[] {
  const networks = Map.groupBy(shares, ({ asn, service, country }) => `${asn ?? country} ${service}`);
  return [...networks.values()]
    .map((parts) => ({ ...parts[0], size: parts.reduce((sum, { size }) => sum + size, 0) }))
    .sort((a, b) => b.size - a.size);
}

/** The institution code in a text, or the start of one that already names its place. */
export function bicIn(text: string, { bics }: Pick<Directory, 'bics'>) {
  const code = /^([A-Z\d]{4}[A-Z]{2}[A-Z\d]{0,2})([A-Z\d]{0,3})$/.exec(text.replaceAll(' ', '').toUpperCase())?.[1];
  const place = code?.slice(4, 6).toLowerCase();
  return place && bics[place] ? { code: code!, place } : undefined;
}

/** An address without what people paste around it. */
export const bare = (text: string) => text.trim().replace(/^\[(.*)\]$/, '$1');

/** An address, or a part of one that already says so. */
export const isAddress = (text: string) => Boolean(readAddress(bare(text)) ?? readSpans(bare(text))[0]);

/** Answers that need a file: who has an address or a part of one, and who holds a SWIFT code that no brand has. */
export function liveReader(
  directory: Directory,
  {
    readTable,
    readNumberTable,
    institutionsAt,
    organizationNames,
    stationNames,
    transportNames,
    tripHits,
    network,
  }: Files,
) {
  const brands = new Map(directory.brands.map((brand) => [brand.id, brand]));
  const networks = new Map(directory.transport.map((network) => [network.id, network]));
  const behind = ({ service, carrier }: Holder) =>
    [...new Set([service, carrier])].flatMap((id): Brand[] => (id && brands.has(id) ? [brands.get(id)!] : []));

  return (text: string): (() => Promise<Live>) | undefined => {
    const query = bare(text);
    const address = readAddress(query);
    if (address)
      return async () => {
        const holder = await holderAt(address, readTable);
        if (!holder) throw new Error('The address tables are not available');
        const { country } = holder;
        return [
          {
            key: `ip ${address.ip}`,
            to: { ip: address.ip },
            subject: { address: address.ip, holder },
            fit: WHOLE,
            weight: 5000,
          },
          ...behind(holder).map((brand, index): Hit => {
            const place = country && brand.regions.includes(country) ? country : undefined;
            return {
              key: brandKey(brand),
              to: brandRoute(brand, place),
              subject: { brand, place },
              fit: START,
              weight: -index,
            };
          }),
          ...(country
            ? [{ key: placeKey(country), to: { place: country }, subject: { place: country }, fit: WORD, weight: 0 }]
            : []),
        ];
      };

    const numbers = query.includes('.') ? [] : readNumbers(query);
    if (numbers.length)
      return async () =>
        (
          await Promise.all(
            numbers.map(async (number) => ({ number, origin: await originOf(number, readNumberTable) })),
          )
        )
          .filter(({ origin }) => origin.place || origin.carrier)
          .map(({ number, origin }, index): Hit => ({
            key: `number ${number}`,
            to: { number },
            subject: { number, region: origin.region ?? territoryOf(number, directory), origin },
            fit: number.length < WRITTEN ? START : WHOLE,
            weight: -index,
          }));

    const spans = readSpans(query);
    if (spans.length)
      return async () => {
        for (const span of spans) {
          const shares = await holdersIn(span, readTable);
          if (!shares) throw new Error('The address tables are not available');
          if (shares === 'wide') return 'wide';
          const held = byNetwork(shares.filter(({ asn, service }) => asn || service));
          if (held.length)
            return held.slice(0, NETWORKS).map(({ first, size, ...holder }): Hit => {
              const ip = addressOf(first);
              return {
                key: `ip ${ip}`,
                to: { ip },
                subject: { address: ip, holder, part: true },
                fit: START,
                weight: size,
              };
            });
        }
        /* Private and reserved addresses have nobody to name. */
        const ip = addressOf(spans[0].first);
        return [{ key: `ip ${ip}`, to: { ip }, subject: { address: ip, holder: NOBODY }, fit: START, weight: 0 }];
      };

    const bic = bicIn(query, directory);
    const holders = bic
      ? async () => {
          const listed = new Set(directory.banks.flatMap(({ bics }) => bics));
          const found = (await institutionsAt(bic.place)).filter(
            ({ bic: code }) => code.startsWith(bic.code) && !listed.has(code),
          );
          return found.slice(0, INSTITUTIONS).map(({ bic: code, names, local }, index): Hit => ({
            key: `bic ${code}`,
            to: { bic: code },
            subject: { bic: code, names, local, place: bic.place },
            fit: code === bic.code ? WHOLE : START,
            weight: -index,
            evidence: marked(code, 0, bic.code.length),
          }));
        }
      : undefined;
    const named = isNamed(query)
      ? [
          ...shardsIn(query).map((shard) => async () => stationHits(await stationNames(shard), query, network)),
          ...ORGANIZATIONS.map(
            ({ kind }) =>
              async () =>
                organizationHits(kind, await organizationNames(kind), query),
          ),
        ]
      : [];
    const transport = [
      ...nameShards(query).map(
        (shard) => async () => transportHits(await transportNames(shard), query, networks, network),
      ),
      ...numberedIn(directory.transport, query).map(
        ({ id }) =>
          () =>
            tripHits(id, query),
      ),
    ];
    const asked = [holders, ...named, ...transport].filter((read) => read !== undefined);
    if (asked.length)
      return async () => {
        const answers = await Promise.allSettled(asked.map((read) => read()));
        const hits = answers.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
        if (!hits.length && answers.some((result) => result.status === 'rejected'))
          throw new Error('Search unavailable');
        return hits;
      };
  };
}
