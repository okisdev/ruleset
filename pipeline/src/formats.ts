/** The shapes of the published files, for everything that writes or reads them. This file imports nothing, so a page and a Worker can use it too. */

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
export interface Airport extends Names {
  metro?: string;
  iata: string;
  icao?: string;
  timezone: string;
  region: string;
  type: 'hub' | 'large' | 'medium' | 'small' | 'heliport' | 'seaplane';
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

/** Minutes since midnight on the origin service day. Overnight times may exceed 1440. */
export type RailCall = [code: string, arrival: number, departure: number];
export interface RailTrip {
  id: string;
  numbers: string[];
  service: string;
  stops: RailCall[];
}
export interface RailStop {
  code: string;
  name: string;
  pinyin?: string;
  position?: [number, number];
}
export interface RailFeed {
  version: string;
  tag: string;
  digest: string;
  coordinatesDigest: string;
  rejected: string[];
  start: string;
  end: string;
  stops: RailStop[];
  days: Record<string, string[]>;
  trips: RailTrip[];
}
export interface RailStation extends Names {
  id: string;
  codes: string[];
  position?: [number, number];
  city?: string;
  links: string[];
}

export interface RailEdition extends Pick<
  RailFeed,
  'version' | 'tag' | 'digest' | 'coordinatesDigest' | 'start' | 'end'
> {
  stops: number;
  located: number;
  trips: number;
  calls: number;
  excluded: number;
  from: string;
  until: string;
}
export interface RailIndex {
  agency: string;
  timezone: string;
  editions: RailEdition[];
}
export interface RailSchedule {
  version: string;
  days: RailFeed['days'];
  numbers: Record<string, string[]>;
}
export type RailPoint = [number, number];
export interface RailLine extends Names {
  id: string;
  kind: 'high-speed' | 'conventional' | 'intercity' | 'suburban';
  ref?: string;
  stops: string[];
  distance: number;
}
export interface RailTrack {
  id: number;
  name?: string;
  kind: RailLine['kind'];
  lines: string[];
  service?: string;
  usage?: string;
  speed?: string;
  electrified?: string;
  nodes: [number, number][];
  path: RailPoint[];
}
export interface RailFacility extends Names {
  id: number;
  type: string;
  code: string;
  position: RailPoint;
}
export interface RailNetwork {
  source: string;
  date: string;
  lines: RailLine[];
  cells: { file: string; frame: [number, number, number, number]; total: number }[];
  tracks: number;
  facilities: number;
  vertices: number;
}
export type RailOverview = [lineId: string, paths: RailPoint[][]][];

export interface RailSegment {
  from: string;
  to: string;
  lines: string[];
  path: RailPoint[];
  confidence: 'relation' | 'inferred';
}
export interface RailPath {
  id: string;
  segments: (RailSegment | null)[];
}
export interface RailPathBook {
  segments: RailSegment[];
  trips: Record<string, (number | null)[]>;
}

export interface RailMovement {
  id: string;
  number: string;
  service: string;
  start: number;
  end: number;
  lines: string[];
  path: RailPoint[];
}
export interface RailWindow {
  file: string;
  hour: number;
  frame: [number, number, number, number];
  count: number;
}

export interface RailWindowData {
  sections: Pick<RailMovement, 'path' | 'lines'>[];
  movements: (Omit<RailMovement, 'path' | 'lines'> & { section: number })[];
}

export type TransitRegion = 'sg' | 'hk';
export type TransitMode = 'bus' | 'metro' | 'light-rail' | 'tram' | 'funicular';
/** Local identifiers are scoped to a network. Only station refers to the global directory. */
export interface BoardingPoint {
  name: string;
  zh?: string;
  zhHant?: string;
  road?: string;
  codes: string[];
  station?: string;
  special?: boolean;
  arrivalCode?: string;
  fareIds?: Record<string, string>;
  aliases?: string[];
  position: [number, number];
}
export interface TransitPattern {
  baseFare?: number;
  zh?: string;
  zhHant?: string;
  id: string;
  line: string;
  name: string;
  mode: TransitMode;
  operator: string;
  color: string;
  stops: string[];
  distance?: number[];
  direction: string;
  category?: string;
  frequency?: string[];
}
export interface TransitNetwork {
  start: string;
  end: string;
  region: TransitRegion;
  timezone: string;
  version: string;
  points: Record<string, BoardingPoint>;
  patterns: TransitPattern[];
}
export interface TransitTimes {
  frequencies?: Record<string, [calendar: number, start: number, end: number, seconds: number][]>;
  version: string;
  holidays: string[];
  /** Local service minutes for weekday, Saturday and Sunday or holiday. Minus one means unavailable. */
  windows: Record<string, [number, number, number, number, number, number][]>;
  calendars: { days: number[]; start: string; end: string; exceptions: Record<string, number> }[];
  scheduled: Record<
    string,
    {
      profiles: number[][];
      runs: [startSeconds: number, profile: number, calendar: number][];
    }
  >;
}
export interface TransitWalks {
  links: [from: string, to: string, metres: number, exit?: string, entry?: string][];
}

export type TransitExit = [stop: string, ref: string, position: [number, number]];
export interface TransitVolume {
  month: string;
  counts: Record<string, number[]>;
}
export type TransitShapes = Record<string, [number, number][]>;
export interface TransitStatus {
  updated: number;
  alerts: { lines: string[]; text: string }[];
  lifts: { station: string; text: string }[];
  crowds: { station: string; level: 'low' | 'medium' | 'high'; until: number }[];
}
export type FareGroup = 'rail' | 'airport' | 'light';
export type HongKongFares = Record<FareGroup, { pairs: Record<string, number>; rates: (number | null)[][] }>;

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

export interface StationAccess {
  categories: Record<string, [en: string, zh: string]>;
  stations: Record<string, [code: string, en: string, zh: string][]>;
}

export interface IndoorGraph {
  nodes: [number, number, number][];
  links: [from: number, to: number, decimetres: number, kind: number, barrier: number, both: number][];
  anchors: Record<string, number>;
  gates: number[];
}
export type Interchange = [from: string, to: string, metres: number, exit: string, entry: string];

export type JpRailMode = 'shinkansen' | 'rail' | 'subway' | 'tram' | 'monorail' | 'agt' | 'maglev' | 'funicular';
export type JpOperatorClass =
  | 'jr'
  | 'major-private'
  | 'subway'
  | 'regional-private'
  | 'third-sector'
  | 'tram'
  | 'monorail'
  | 'funicular';
export type JpEvidenceTier = 'live' | 'schedule' | 'topology';

export interface JpOperator extends Names {
  id: string;
  local: string;
  class: JpOperatorClass;
  modes: JpRailMode[];
  color: string;
  url?: string;
  statusUrl?: string;
  prefectures: string[];
  evidence: JpEvidenceTier;
  lines: number;
  stations: number;
}

export interface JpStatutoryLine extends Names {
  id: string;
  operator: string;
  local: string;
  mode: JpRailMode;
  n02Type: string;
  n02Class: string;
  color: string;
  lengthKm: number;
  stations: string[];
}

export interface JpStationLineRef {
  line: string;
  operator: string;
  n02: string;
  code?: string;
}

export interface JpRailStation extends Names {
  id: string;
  operator: string;
  local: string;
  kana?: string;
  n02Group: string;
  n02Codes: string[];
  prefecture: string;
  city?: string;
  position: [longitude: number, latitude: number];
  hub?: string;
  modes: JpRailMode[];
  lines: JpStationLineRef[];
  ridership?: number;
  ridershipYear?: number;
  directoryId?: string;
  directoryLinks?: string[];
}

export interface JpHub extends Names {
  id: string;
  local: string;
  prefecture: string;
  position: [longitude: number, latitude: number];
  stations: string[];
  operators: string[];
  ridership?: number;
  crossName?: true;
  note?: string;
}

export interface JpRailSourceDigest {
  name: string;
  edition: string;
  sha256: string;
  license: string;
}

export interface JpRailDirectory {
  version: string;
  timezone: string;
  sources: JpRailSourceDigest[];
  operators: JpOperator[];
  lines: JpStatutoryLine[];
  stations: JpRailStation[];
  hubs: JpHub[];
}

export interface JpRailIndex {
  version: string;
  timezone: string;
  sources: JpRailSourceDigest[];
  counts: {
    operators: number;
    lines: number;
    stations: number;
    hubs: number;
    matchedDirectory: number;
    withRidership: number;
    services?: number;
    tracks?: number;
    cells?: number;
    stationCodes?: number;
    stationKana?: number;
    throughLinks?: number;
    scheduledFeeds?: number;
    scheduledStations?: number;
    scheduledTrips?: number;
    fareFeeds?: number;
    farePairs?: number;
    liveLines?: number;
    exits?: number;
    exitStations?: number;
    walks?: number;
    indoorHubs?: number;
  };
  prefectures: Record<string, { stations: number; operators: number }>;
}

export interface JpRailTrack {
  id: number;
  mode: JpRailMode;
  services: string[];
  path: RailPoint[];
  nodes: [number, number][];
  name?: string;
  operator?: string;
  service?: string;
  usage?: string;
  gauge?: string;
  electrified?: string;
  voltage?: string;
  frequency?: string;
  speed?: string;
  tunnel?: true;
  bridge?: true;
}

export interface JpRailNetwork {
  source: string;
  date: string;
  sha256: string;
  license: string;
  tracks: number;
  vertices: number;
  gauges: Record<string, number>;
  electrifications: Record<string, number>;
  cells: { file: string; frame: [number, number, number, number]; total: number }[];
}

export type JpRailOverview = [id: string, color: string, mode: JpRailMode, paths: RailPoint[][]][];

export interface JpStoppingTier extends Names {
  id: string;
  local: string;
  color?: string;
  stops: string[];
}

export interface JpThroughCorridor extends Names {
  id: string;
  local: string;
  operators: string[];
  services: string[];
  junctions: string[];
  note: string;
}

export interface JpServiceLine extends Names {
  id: string;
  operator: string;
  operators?: string[];
  code?: string;
  local: string;
  mode: JpRailMode;
  color: string;
  statutoryLines: string[];
  stops: string[];
  tiers?: JpStoppingTier[];
  through?: string[];
  distanceKm: number;
  shapeShard: number;
  osmIds: number[];
}

export interface JpStationMeta {
  kana?: string;
  codes?: string[];
  osmId?: number;
}

export interface JpScheduleFeedMeta {
  id: string;
  operator: string;
  name: string;
  local: string;
  source: 'odpt' | 'gtfs-jp';
  license: string;
  url: string;
  version: string;
  start?: string;
  end?: string;
  sha256: string;
  file: string;
  fareFile?: string;
  routes: number;
  stops: number;
  matchedStations: number;
  trips: number;
  calls: number;
  fares: number;
}

export interface JpScheduleIndex {
  version: string;
  timezone: 'Asia/Tokyo';
  feeds: JpScheduleFeedMeta[];
  byStation: Record<string, string[]>;
  byOperator: Record<string, string[]>;
}

export interface JpScheduleCalendar {
  id: string;
  label: string;
  local: string;
  days?: number[];
  start?: string;
  end?: string;
  exceptions?: Record<string, number>;
}

export interface JpScheduleStop {
  name: string;
  local: string;
  code?: string;
  station?: string;
  position?: [number, number];
  road?: true;
}

export interface JpScheduleRoute {
  id: string;
  name: string;
  local: string;
  code?: string;
  color?: string;
  service?: string;
  statutoryLine?: string;
  odptRailway?: string;
}

export interface JpScheduleFeed {
  id: string;
  operator: string;
  source: 'odpt' | 'gtfs-jp';
  license: string;
  version: string;
  start?: string;
  end?: string;
  sha256: string;
  calendars: JpScheduleCalendar[];
  trainTypes: Record<string, { name: string; local: string }>;
  stops: Record<string, JpScheduleStop>;
  externalDestinations?: Record<string, { name: string; local: string; station?: string }>;
  routes: JpScheduleRoute[];
  /** Each profile is an ordered call list: [stopId, arrOffsetMin, depOffsetMin]. */
  profiles: [stopId: string, arrOffset: number, depOffset: number][][];
  /** Each run is [routeIdx, calIdx, profileIdx, startMin, typeKey, destStopId, trainNo?]. */
  runs: [
    routeIdx: number,
    calIdx: number,
    profileIdx: number,
    startMin: number,
    typeKey: string,
    destStopId: string,
    trainNo?: string,
  ][];
}

export type JpFarePrice = [ticket: number, ic?: number, childTicket?: number, childIc?: number];

export interface JpFareTable {
  feed: string;
  operator: string;
  currency: 'JPY';
  license: string;
  issued?: string;
  flat?: JpFarePrice;
  keys: string[];
  stopZones?: Record<string, number>;
  pairs: Record<number, [to: number, ticket: number, ic?: number, childTicket?: number, childIc?: number][]>;
}

export interface JpExit {
  id: number;
  ref?: string;
  name?: string;
  local?: string;
  position: [number, number];
  wheelchair?: boolean;
  elevator?: boolean;
  level?: string;
}

export interface JpHubWalk {
  from: string;
  to: string;
  hub: string;
  metres: number;
  minutes: number;
  source: 'osm' | 'estimate';
  stepFree?: boolean;
  indoor?: boolean;
  separateGates: boolean;
}

export interface JpAccessIndex {
  source: string;
  date: string;
  sha256: string;
  license: string;
  exits: number;
  exitStations: number;
  walks: number;
  walkHubs: number;
  indoorHubs: string[];
  walkGraphHubs: string[];
}
