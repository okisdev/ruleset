import type {
  Airport,
  PageBrand as Brand,
  PageCity as City,
  Names,
  OrganizationKind,
  OrganizationNames,
  PageNetwork,
  StationNames,
} from 'atlas-pipeline/formats';
import type { TransportName } from 'atlas-pipeline/transport/model';
import type { Holder } from '../lookup/tables.ts';
import type { Origin } from '../lookup/numbers.ts';
import type { Route } from '../page/route.ts';

/** What a hit is about. A row names it, and the route opens it. */
export type Subject =
  | { network: PageNetwork }
  /** A line or a place of a network. */
  | { transport: TransportName }
  /** Who runs lines of a network. */
  | { operator: Names; network: string }
  /** The number of a train. */
  | { trip: string; network: string }
  | { brand: Brand; place?: string }
  | { airport: Airport }
  | { model: string; mark?: string }
  | { city: City }
  | { station: StationNames }
  | { place: string }
  | { kind: string; type?: string }
  /** An address, or the first of a network among those that an unfinished one can still become. */
  | { address: string; holder: Holder; part?: true }
  /** A phone number with its calling code, or the start of one. */
  | { number: string; region?: string; origin: Origin }
  | { organization: OrganizationNames; kind: OrganizationKind }
  | { bic: string; name: string; local?: string; place: string };

/** How well the text fits, from the whole of a name or code to a part somewhere inside. */
export const WHOLE = 0;
export const START = 1;
export const WORD = 2;
export const AROUND = 3;
export const INSIDE = 4;
/** Added to the weight in the open network, which answers before the rest of the world. */
export const OPEN = 10_000;

export interface Hit {
  /** One subject has one key, whatever led to it. */
  key: string;
  to: Route;
  subject: Subject;
  fit: number;
  /** Orders the hits of one fit. */
  weight: number;
  /** The number, code or domain that matched, when the name does not show why. */
  evidence?: { text: string; from: number; to: number };
}
