/** The shapes of the published files, for everything that writes or reads them. This file has types alone, so a page and a Worker can use it too. */
import type { NetworkEntry } from './transport/model.ts';

/** One name in each language of the directory. */
export interface Names {
  name: string;
  zh: string;
  zhHant: string;
}

export interface Owner extends Names {
  id: string;
}
export interface Service extends Names {
  id: string;
  owner?: string;
  category: string;
  subcategory?: string;
  region?: string;
  domains: string[];
}
export interface BrandType extends Names {
  id: string;
}
export interface Merchant {
  type: string;
  about?: string;
  aliases?: string[];
}
export interface Phone {
  region: string;
  /** As dialled inside the region. */
  number: string;
  /** Absent when the number works only inside its region. */
  international?: string;
  use: ('support' | 'outbound' | 'card-loss')[];
  source: string;
  checked: string;
}
export interface Brand extends Service, Partial<Merchant> {
  statements?: string[];
  icon?: string;
  phones?: Phone[];
}
export interface CallingCode {
  region: string;
  code: string;
  /** What its numbers start with when other places share the code. */
  areas: string[];
}

export interface Carrier {
  id: string;
  /** Null for a network without a territory, such as a satellite one. */
  region: string | null;
  access: ('mobile' | 'broadband' | 'satellite')[];
  virtual?: true;
  hosts?: string[];
  plmns: string[];
  asns: number[];
  sources: string[];
  checked: string;
}
export interface Airline {
  id: string;
  region: string;
  cargo?: true;
  iata: string[];
  icao: string[];
  callsigns?: Record<string, string>;
  prefixes?: string[];
  dot?: string[];
  alliance?: 'oneworld' | 'star' | 'skyteam';
  hubs?: string[];
  sources: string[];
  checked: string;
}
export interface Leg {
  id: string;
  region: string;
  from: string;
  to: string;
}
export interface AircraftType {
  id: string;
  name: string;
  manufacturer: string;
  icao?: string;
  iata?: string[];
  sources: string[];
  checked: string;
}
export interface AircraftCatalog {
  notice: string;
  aircraftTypes: AircraftType[];
}
export type CodePeriod = {
  kind: 'iata' | 'icao';
  code: string;
  region: string;
  start?: string;
  end?: string;
  checked: string;
  sources: string[];
} & ({ id: string; name?: string } | { id: null; name: string });
export interface CodeHistory {
  airports: CodePeriod[];
  airlines: CodePeriod[];
}

export interface Flight extends Leg {
  number: string;
  shares?: string[];
  itinerary?: string[];
  departure?: string;
  arrival?: string;
  arrivalDayOffset?: number;
  departureTerminal?: string;
  arrivalTerminal?: string;
  aircraftType?: string;
  start: string;
  end: string;
  /** ISO weekdays, Monday first. Absent for a single date. */
  days?: string;
}

export interface USFlight extends Leg {
  count: number;
  departuresScheduled?: number;
  seats?: number;
  passengers?: number;
  loadFactor?: number;
  averageSeats?: number;
  averagePassengers?: number;
  aircraftMix?: Record<string, number>;
}

export type FlightFeed = { start: string; end: string } & (
  | { source: 'hk' | 'tw' | 'tpe' | 'kr'; flights: Flight[] }
  | { source: 'us'; flights: USFlight[] }
);

export type FlightSnapshot = FlightFeed & {
  checked: string;
  sources: string[];
  coverage: 'partial' | 'sample';
} & (
    | { source: 'hk'; dateBasis: 'airport'; airport: 'HKG' }
    | { source: 'tw' | 'tpe' | 'kr'; dateBasis: 'departure' }
    | { source: 'us'; dateBasis: 'month' }
  );
export interface FlightCatalog {
  notice: string;
  feeds: FlightSnapshot[];
}
export type EmergencyService = 'police' | 'ambulance' | 'fire';
export interface Territory {
  region: string;
  /** Codes of ISO 4217, the main one first. */
  currencies?: string[];
  /** A number without a use reaches every service. */
  emergency?: { number: string; use?: EmergencyService[] }[];
  /** The letters of the plugs that fit. */
  plugs?: string[];
  /** Volts. */
  voltage?: number;
  /** The side of the road. */
  drives?: 'left' | 'right';
}
export interface City extends Names {
  /** The territory and the key of the city in it. */
  id: string;
  region: string;
  /** The part of its ISO 3166-2 code after the country. */
  subdivision?: string;
  position: [longitude: number, latitude: number];
  /** A name of the IANA time zone database. */
  timezone?: string;
  /** The people in and around it, as a rough number to put cities in order. */
  population?: number;
  wikidata?: string;
}
export interface Station extends Names {
  id: string;
  region: string;
  /** The telegraph code of China Railway, `VNP`, or the code of the MTR, `ADM`. */
  code?: string;
  type: 'railway' | 'metro' | 'light-rail';
  /** Its name where it stands, when that is neither English nor Chinese. */
  local?: string;
  /** The ID of its city. */
  city?: string;
  position: [longitude: number, latitude: number];
  wikidata?: string;
  /** Published only: the networks whose data has it. */
  networks?: string[];
}
/** What a search needs to know of a station. A Chinese name that repeats the English one is absent. */
export type StationNames = Pick<Station, 'id' | 'region' | 'type' | 'code' | 'name' | 'local' | 'city' | 'networks'> &
  Partial<Pick<Station, 'zh' | 'zhHant'>> & {
    /** Its place among all of them, the best known first. */
    rank: number;
  };
export const airportStatuses = ['planned', 'construction', 'closed'] as const;
export interface Airport extends Names {
  /** Its territory and its English name. A code can move to another airport, and this stays. */
  id: string;
  metro?: string;
  /** Absent before it has one and after another airport took it over. `code-history.json` has the periods. */
  iata?: string;
  icao?: string;
  timezone: string;
  region: string;
  type: 'hub' | 'large' | 'medium' | 'small' | 'heliport' | 'seaplane';
  /** Absent while it has scheduled flights. */
  status?: (typeof airportStatuses)[number];
  /** Without an ID when the directory does not list the city. */
  city: Names & { id?: string };
  position: [longitude: number, latitude: number];
  /** The brand that runs it. */
  brand?: string;
}
export interface Bank {
  id: string;
  region: string;
  bics: string[];
}
export interface CardNetwork {
  id: string;
  /** Home markets, independent of where a card is accepted. */
  regions: string[];
  sources: string[];
  checked: string;
}
/** The entries of every subject, by the name of its published file. */
export interface Subjects {
  territories: Territory[];
  cities: City[];
  stations: Station[];
  carriers: Carrier[];
  airlines: Airline[];
  airports: Airport[];
  banks: Bank[];
  cardNetworks: CardNetwork[];
}
export interface Institution {
  name: string;
  /** The legal name when it is not in Latin letters. */
  local?: string;
  lei: string;
}

/** A hotel under the name of a brand. The published file of the brand lists them. */
export interface Hotel extends Pick<Names, 'name'>, Partial<Omit<Names, 'name'>> {
  /** The code of the hotel group where it has one. */
  id: string;
  region: string;
  city: string;
  address?: string;
  phone?: string;
  /** Its own page. */
  url?: string;
  position: [longitude: number, latitude: number];
}

/** A store of a chain. The published file names the brand and the territory. */
export interface Store {
  /** The code that the chain gives it. */
  id: string;
  /** What tells it from the others. Absent when it is called like its brand. */
  name?: string;
  city?: string;
  address?: string;
  phone?: string;
  position: [longitude: number, latitude: number];
}

/** A university or a hospital of a territory. */
export interface Organization extends Pick<Names, 'name'>, Partial<Omit<Names, 'name'>> {
  /** The last part of its ID in the Research Organization Registry. */
  id: string;
  region: string;
  /** Its name where it stands, when that is neither English nor Chinese. */
  local?: string;
  aliases?: string[];
  /** The city as the registry names it. */
  place: string;
  /** The ID of its city. */
  city?: string;
  position: [longitude: number, latitude: number];
  /** The position is that of its city. */
  near?: true;
  domains?: string[];
  url?: string;
  /** The year it was founded. */
  established?: number;
  /** The brand of the directory that it is. */
  brand?: string;
}

export type OrganizationKind = 'universities' | 'hospitals';

export interface MapPoint extends Pick<Hotel, 'id' | 'region' | 'position' | 'name' | 'zh' | 'zhHant'> {
  type: Station['type'] | 'hotel' | 'store' | 'hospital' | 'university';
  brand?: string;
  near?: true;
}

export interface MapBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}
export interface MapCell extends MapBounds {
  id: string;
  layer: 'landmarks' | 'businesses';
}
export interface Viewport extends MapBounds {
  zoom: number;
}

/** What a search needs to know of an organization. */
export type OrganizationNames = Pick<
  Organization,
  'id' | 'region' | 'name' | 'zh' | 'zhHant' | 'local' | 'aliases' | 'domains' | 'brand'
>;

/** Where a stretch of addresses starts, with its territory, its AS number and its service. */
export type LookupRow = [start: string, country: string | null, asn: string | null, service: string | null];
/** What the holder of an AS number does. A cloud and a content network are `hosting`. */
export type NetworkKind = 'isp' | 'hosting' | 'business' | 'education' | 'government';
export interface LookupChunk {
  version: string;
  networks: Record<string, { name: string; kind?: NetworkKind; carrier?: string }>;
  rows: LookupRow[];
}
/** The first address of each chunk. The chunks of one index have its version. */
export interface LookupIndex {
  version: string;
  4: string[];
  6: string[];
  /** The text that the license of the source asks every copy to carry. */
  notice?: string;
}

/** Where the addresses of a stretch are thought to be. */
export interface Place {
  country: string;
  /** The part of its ISO 3166-2 code after the country. */
  subdivision?: string;
  /** In English, as the source names it. */
  name: string;
  position: [longitude: number, latitude: number];
  /** The city of the directory that it is or is part of. */
  city?: string;
}
/** Where a stretch starts, without its trailing zeros, and its place in the chunk. */
export type PlaceRow = [start: string, place: number | null];
export interface PlaceChunk {
  version: string;
  places: Place[];
  rows: PlaceRow[];
}

/** Where the numbers that start alike were given out. */
export interface NumberPlace extends Pick<Names, 'name'>, Partial<Omit<Names, 'name'>> {
  /** Absent when the start fits several territories. */
  region?: string;
  /** The city of the directory. */
  city?: string;
}
/** Who the numbers that start alike were given to. A number keeps its digits when it moves to another carrier. */
export interface NumberCarrier extends Pick<Names, 'name'>, Partial<Omit<Names, 'name'>> {
  region?: string;
  brand?: string;
}
/** The first digits of every file, with the calling code. The longest that a number starts with has its answer. */
export interface NumberIndex {
  version: string;
  notice: string;
  files: string[];
}
export interface NumberChunk {
  version: string;
  notice: string;
  places: NumberPlace[];
  carriers: NumberCarrier[];
  /** A place and a carrier by the first digits of a number. The longest match counts. */
  prefixes: Record<string, [place: number | null, carrier: number | null]>;
}

export interface Cards {
  books: Record<string, { ctag: string; ids: string[] }>;
  cards: Record<string, { etag: string; card: string }>;
}

/** Where an entry was checked, which the page leaves out. */
export type Evidence = 'sources' | 'checked' | 'wikidata';
type WithoutEvidence<Entry> = Entry extends unknown ? Omit<Entry, Evidence> : never;

/** What the page loads. It is not published. */
export type { Profiles } from './subjects/aircraft.ts';
export type { AirportGuide } from './subjects/guide.ts';
export interface PageDirectory extends PageSubjects {
  /** The networks of `catalog/transport/`. */
  transport: PageNetwork[];
  equipment: Omit<AircraftType, 'sources' | 'checked'>[];
  registrations: { id: string; aircraftType: string; marks: string[]; msn: string; hex: string[] }[];
  fleetBrands: string[];
  aircraftRecords: number;
  guide: { airports: string[]; airlines: string[]; stations: string[]; total: number };
  flightLegs: number;
  flightDays: number;
  aircraftTypes: number;
  flightArchives: number;
  types: Record<string, Names>;
  brands: PageBrand[];
  /** How many SWIFT codes each place has. */
  bics: Record<string, number>;
  callingCodes: CallingCode[];
  /** How many hotels each brand has in each place. */
  hotels: Record<string, Record<string, number>>;
  /** How many stores each brand has in each place. */
  stores: Record<string, Record<string, number>>;
  /** How many universities and hospitals each place has. */
  organizations: Record<OrganizationKind, Record<string, number>>;
  /** How many stations each territory has. */
  stations: Record<string, number>;
  /** The brands of a group with hotels, by the brand that stands for the group. */
  groups: Record<string, string[]>;
  books: Record<string, number>;
  /** How many address ranges each place has. */
  networks: Record<string, number>;
}
export type PageNetwork = Pick<
  NetworkEntry,
  | 'id'
  | 'name'
  | 'zh'
  | 'zhHant'
  | 'aliases'
  | 'regions'
  | 'modes'
  | 'capabilities'
  | 'numbers'
  | 'timezone'
  | 'airports'
> & { operators: string[] };
export type PageSubjects = { [Name in Exclude<keyof Subjects, 'stations'>]: WithoutEvidence<Subjects[Name][number]>[] };
export type PageCity = PageSubjects['cities'][number];
export interface PageBrand extends Pick<
  Brand,
  'id' | 'name' | 'zh' | 'zhHant' | 'aliases' | 'domains' | 'type' | 'icon'
> {
  about?: Names;
  /** The icon is dark on nothing, so a dark page puts it on a light plate. */
  plate?: true;
  regions: string[];
  phones?: (Pick<Phone, 'region' | 'number' | 'international'> & { shown: string })[];
  /** The files of its address ranges, with how many each holds. */
  networks?: { file: string; total: number }[];
}

export interface IndoorFeature {
  name: string;
  zh: string;
  zhHant: string;
  kind: string;
  point: [number, number, number];
  ref?: string;
}

export interface StationPlan {
  station: string;
  asOf: string;
  floors: {
    name: string;
    zh: string;
    zhHant: string;
    ordinal: number;
    rings: [number, number][][];
    units: [number, number][][];
    facilities: IndoorFeature[];
  }[];
}

export interface IndoorGraph {
  nodes: [number, number, number][];
  links: [from: number, to: number, decimetres: number, kind: number, barrier: number, both: number][];
  anchors: Record<string, number>;
  gates: number[];
}
