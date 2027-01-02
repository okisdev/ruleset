import type { Names } from '../formats.ts';

export const modes = [
  'high-speed',
  'intercity',
  'suburban',
  'rail',
  'metro',
  'light-rail',
  'tram',
  'monorail',
  'people-mover',
  'maglev',
  'funicular',
  'cable-car',
  'bus',
  'ferry',
] as const;
export type Mode = (typeof modes)[number];

export const placeKinds = [
  'complex',
  'station',
  'platform',
  'stop',
  'entrance',
  'airport',
  'terminal',
  'gate',
  'port',
] as const;
export type PlaceKind = (typeof placeKinds)[number];

export const statuses = ['planned', 'construction', 'open', 'closed'] as const;
export type Status = (typeof statuses)[number];

export type Point = [longitude: number, latitude: number];
export type Frame = [west: number, south: number, east: number, north: number];

/** What somebody else calls an entity, with the first and last day it held. */
export interface Code {
  scheme: string;
  value: string;
  from?: string;
  to?: string;
}

/** The names of an entity, with the one on its signs when that is in another language. */
export interface Titles extends Names {
  local?: string;
}

export interface Place extends Titles {
  id: string;
  kind: PlaceKind;
  /** The place it is part of: a platform of a station, a station of a complex, a terminal of an airport. */
  parent?: string;
  /** Open when absent. */
  status?: Exclude<Status, 'open'>;
  /** How the local name is read aloud. */
  reading?: string;
  position?: Point;
  /** An ISO 3166-2 code in lowercase. */
  subdivision?: string;
  city?: string;
  road?: string;
  /** Brands. */
  operators?: string[];
  codes?: Code[];
  /** Other names people search for. */
  aliases?: string[];
  /** Called at on some days only. */
  occasional?: true;
  /** Passengers pass a border inspection here. */
  border?: true;
  riders?: { year: number; daily: number };
  note?: string;
  /** Published only: the directory has it as a station. */
  listed?: true;
  /** Published only: the airport it serves on foot, and which of its terminals. */
  airport?: string;
  terminals?: string[];
}

/**
 * Infrastructure is what the law or the map calls a line. A service is what passengers ride. A corridor is a set of
 * services whose trains run through from one to the next.
 */
export const roles = ['infrastructure', 'service', 'corridor'] as const;
export type Role = (typeof roles)[number];

export interface Line extends Titles {
  id: string;
  role: Role;
  mode: Mode;
  operators: string[];
  /** The number or letters on its signs. */
  sign?: string;
  color?: string;
  codes?: Code[];
  /** The infrastructure a service runs on, or the services a corridor joins. */
  over?: string[];
  /** The stations of infrastructure in order. A service has patterns. */
  places?: string[];
  kilometers?: number;
  note?: string;
  /** For passengers who change to or from a flight without entering the territory. */
  transitOnly?: true;
  /** Does not run at present. */
  suspended?: true;
  /** What a line that is kept by hand was checked against, and when. */
  sources?: string[];
  checked?: string;
}

/** Trains that run under a number on some weekdays, from 1 for Monday, where nobody publishes their times as data. */
export interface ListedTrain {
  number: string;
  days?: number[];
}
export interface ListedTrains {
  /** In the order of the calls, and against it. */
  forward?: ListedTrain[];
  back?: ListedTrain[];
  /** The first day of the timetable that numbers them. */
  from: string;
}

/** One ordered list of calls. Through running names more than one line. */
export interface Pattern extends Partial<Titles> {
  id: string;
  lines: string[];
  calls: string[];
  /** Where it goes as its signs say, when that is not the name of its last stop. */
  towards?: string;
  /** The last station of its vehicles, when that is beyond the calls this pattern knows. */
  bound?: string;
  kind?: string;
  color?: string;
  /** Kilometers from the first call. */
  distance?: number[];
  /** Runs back over the same calls. A list for one direction alone says nothing about the other. */
  both?: true;
  /** The source lists the major stops only. */
  partial?: true;
  trains?: ListedTrains;
  /** Calls between which passengers cannot ride. */
  closed?: [from: number, to: number][];
  /** Published only: the section between each call and the next one, null where the track is unknown. */
  path?: (number | null)[];
}

/** The days a service runs, Monday first. */
export interface Calendar extends Partial<Titles> {
  days: boolean[];
  from: string;
  to: string;
  added?: string[];
  removed?: string[];
}

/** Seconds are counted from midnight of the service day, so a night service goes past 86400. */
export type Trip = [
  id: string,
  pattern: string,
  calendar: number,
  profile: number,
  start: number,
  numbers?: string[],
  kind?: string,
];
export type Headway = [calendar: number, start: number, end: number, least: number, most?: number];
export type Hours = [calendar: number, first: (number | null)[], last: (number | null)[]];

export interface Timetable {
  id: string;
  /** A source of the manifest. */
  source: string;
  version: string;
  digest?: string;
  from: string;
  to: string;
  calendars: Calendar[];
  /** Arrival and departure of each call, in seconds from the start of the trip. */
  profiles: number[][];
  trips: Trip[];
  /** Patterns that only this timetable knows. */
  patterns?: Pattern[];
  headways?: Record<string, Headway[]>;
  /** The first and last departure at each call. */
  windows?: Record<string, Hours[]>;
  kinds?: Record<string, Titles>;
}

/** The track between two calls. Inferred means that no source names it. */
export interface Section {
  from: string;
  to: string;
  lines: string[];
  path: Point[];
  inferred?: true;
}
export interface Paths {
  sections: Section[];
  /** The sections of each pattern in order, null where the track is unknown. */
  patterns: Record<string, (number | null)[]>;
}

export interface Track {
  id: number;
  mode: Mode;
  lines: string[];
  path: Point[];
  name?: string;
  use?: string;
  speed?: string;
  gauge?: string;
  power?: string;
  tunnel?: true;
  bridge?: true;
}
export const spotKinds = ['station', 'halt', 'junction', 'yard', 'depot'] as const;
export type SpotKind = (typeof spotKinds)[number];
/** A yard, a junction or another point of the track that no passenger train calls at. */
export interface Spot extends Titles {
  id: number;
  kind: SpotKind;
  code?: string;
  position: Point;
}
export interface TrackCell {
  file: string;
  frame: Frame;
  total: number;
}
export type Overview = [line: string, color: string | null, mode: Mode, paths: Point[][]][];

/** Leads both ways, with the exit at the first place and the entry at the second one in this order. */
export interface Link {
  from: string;
  to: string;
  kind: 'walk' | 'transfer';
  metres: number;
  /** The way back is another one, or there is none. */
  oneWay?: true;
  seconds?: number;
  exit?: string;
  entry?: string;
  /** Inside the fare gates. */
  paid?: boolean;
  stepFree?: boolean;
  indoor?: boolean;
  estimated?: true;
}

export interface Exit {
  place: string;
  ref?: string;
  position: Point;
  name?: string;
  local?: string;
  stepFree?: boolean;
  lift?: boolean;
}

/** Minor units of the currency. */
export type Rate = (number | null)[];
export interface FareTable {
  id: string;
  source: string;
  currency: string;
  from?: string;
  /** What each column of a rate is for. */
  products: string[];
  lines?: string[];
  operators?: string[];
  flat?: Rate;
  /** The fare zone of each place and the rate between two zones. */
  zones?: Record<string, string>;
  pairs?: Record<string, number>;
  rates?: Rate[];
  /** A fare of one boarding, by line. */
  boarding?: Record<string, Rate>;
  distance?: DistanceFare;
}
export interface DistanceFare {
  bands: [kilometers: number | null, rate: number][];
  /** Added once for a pattern of this kind. */
  surcharges: Record<string, number>;
  /** The longest distance that a pattern of this kind counts for. */
  caps: Record<string, number>;
  transfers: { most: number; within: number; gap: { rail: number; other: number } };
}

/** People who enter and leave in each hour: two numbers for every hour of the day. */
export interface Demand {
  month: string;
  places: Record<string, number[]>;
}
export interface Facilities {
  kinds: Record<string, [name: string, zh: string]>;
  places: Record<string, [kind: string, where: string, zh: string][]>;
}

export const capabilities = [
  'map',
  'tracks',
  'timetable',
  'plan',
  'fares',
  'exits',
  'walks',
  'indoor',
  'facilities',
  'motion',
  'demand',
  'riders',
  'boards',
  'trains',
  'status',
] as const;
export type Capability = (typeof capabilities)[number];

export interface Source {
  id: string;
  name: string;
  url: string;
  license: string;
  shareAlike?: true;
}
/** What a network stores in files of their own, so that a file is under the terms of one source. */
export const layerNames = [
  'places',
  'labels',
  'infrastructure',
  'services',
  'patterns',
  'links',
  'exits',
  'paths',
  'tracks',
  'spots',
  'overview',
  'plans',
  'graphs',
  'facilities',
  'demand',
] as const;
export type Layer = (typeof layerNames)[number];
/** A page of an operator about one place. Its address has the code of the place for `{code}`. */
export interface Guide extends Names {
  address: Names;
  schemes: string[];
}
/** What a source adds to the places of another one whose terms do not allow a mix. */
export type Labels = Record<string, { reading?: string; codes?: Code[] }>;

/** One signposted system or one national railway. A country can have many and one can cross borders. */
export interface Manifest extends Names {
  id: string;
  regions: string[];
  /** `UTC` for one without timetables that spans several zones. */
  timezone: string;
  /** What people call it besides its names. */
  aliases?: string[];
  /** The language of local names. */
  language?: string;
  currency?: string;
  frame: Frame;
  /** The codes that the signs show first. */
  signs?: string[];
  sources: Source[];
  /** The source whose terms each layer is under. Timetables and fares name their own. */
  layers: Partial<Record<Layer, string>>;
  live?: Partial<Record<LiveKind, LiveFeed>>;
  /** What turns the download into places, lines and patterns. */
  adapter: string;
  /** The code schemes that tell two entities apart. */
  identifiedBy: string[];
  /** How the numbers of trains look that people search for. */
  numbers?: string;
  /** The modes that need another ticket on top of the fare. */
  supplement?: Mode[];
  guides?: Guide[];
  /** The first day of a release, by version, when that is another day than its version. */
  begins?: Record<string, string>;
}
/** What comes next at a place, where the trains of a line are, and what is wrong in the network. */
export const liveKinds = ['boards', 'trains', 'status'] as const;
export type LiveKind = (typeof liveKinds)[number];
export interface LiveFeed {
  /** What reads the answer, or `file` for observations that a release brings along. */
  format: string;
  source: string;
  /** The code that the feed knows a place, a line or an operator by. */
  scheme?: string;
  /** Where the source shows it to people. */
  url?: string;
}
/** What the Worker may ask for, by network. */
export type LiveKeys = Record<string, Partial<Record<LiveKind, { format: string; keys?: string[] }>>>;

export interface Operator {
  id: string;
  class?: string;
  color?: string;
  codes?: Code[];
  status?: string;
  url?: string;
  subdivisions?: string[];
}

/** What one network stores. The adapters fill it and the validator reads it. */
export interface Network {
  manifest: Manifest;
  operators: Operator[];
  places: Place[];
  labels?: Labels;
  lines: Line[];
  patterns: Pattern[];
  timetables: Timetable[];
  paths?: Paths;
  tracks?: { cells: TrackCell[]; read: (file: string) => Track[] };
  spots?: Spot[];
  overview?: Overview;
  links: Link[];
  exits: Exit[];
  fares: FareTable[];
  /** The version of each source, by its identifier. */
  versions: Record<string, { version: string; digest?: string }>;
}

/** What `catalog/transport/index.json` says about a network. */
export interface NetworkEntry extends Names {
  id: string;
  aliases?: string[];
  regions: string[];
  timezone: string;
  language?: string;
  currency?: string;
  frame: Frame;
  signs?: string[];
  modes: Mode[];
  numbers?: string;
  supplement?: Mode[];
  guides?: Guide[];
  sources: (Source & { version?: string })[];
  layers: Partial<Record<Layer, string>>;
  live: Partial<Record<LiveKind, LiveFeed>>;
  capabilities: Capability[];
  counts: Record<string, number>;
  /** The airports that its places serve on foot. */
  airports?: string[];
  timetables: TimetableEntry[];
  demandShards?: number;
  /** Places with floor plans. */
  indoor?: string[];
  fares?: string[];
}
export interface TransportIndex {
  networks: NetworkEntry[];
  subdivisions: Record<string, Names>;
}
/** An operator with the names of its brand. */
export type NamedOperator = Operator & Names;
export interface TimetableEntry {
  id: string;
  source: string;
  version: string;
  from: string;
  to: string;
  /**
   * How many files it is cut into by place. A file has every trip that calls at one of its places, and the patterns
   * that no line names.
   */
  shards: number;
  /** Has intervals or hours in a file of their own, because it is cut. */
  frequency?: true;
  /** Has trains with numbers, which `numbers.json` leads to. */
  numbered?: true;
  trips: number;
  places: number;
  /** The places it calls at, when it covers only a part of the network. */
  only?: string[];
  /** How many midnights its longest trip passes. */
  nights?: number;
}
/** The trips of a timetable that run in some hours and some part of a network, in `hours.json`. */
export interface Window {
  file: string;
  /** Seconds of the service day. */
  start: number;
  end: number;
  frame: Frame;
  trips: number;
}
export interface PathCell {
  /** The number of its first section. */
  first: number;
  frame: Frame;
}
/** Where a train number calls first, and the trip it is. */
export interface Numbers {
  places: string[];
  numbers: Record<string, [place: number, trip: string][]>;
}
/** A line or a place as a search knows it. */
export interface TransportName extends Partial<Titles> {
  network: string;
  kind: 'line' | PlaceKind;
  id: string;
  name: string;
  /** What its signs show first. */
  code?: string;
  /** Readings, other codes and other names. */
  also?: string[];
  mode?: Mode;
  color?: string;
  /** The directory finds it by its names, so only its codes and other names lead here. */
  listed?: true;
  weight: number;
}
/** What stands for a trip in a link. Trips of different days can share it. */
export const tripKey = ([id, pattern, , , start, numbers]: Trip) => id || numbers?.join('/') || `${pattern}@${start}`;

const count = (text: string) => {
  let sum = 7;
  for (const letter of text) sum = (sum * 31 + letter.codePointAt(0)!) % 1_000_003;
  return sum;
};
export const shardOf = (id: string, shards: number) => count(id) % shards;
