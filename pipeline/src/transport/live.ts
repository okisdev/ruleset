import type { Point, Titles } from './model.ts';

/** One departure or arrival. A code is one of the scheme that the feed of the network names. */
export interface LiveCall {
  line: string;
  /** Where it goes: a code, or the words of the source. */
  to?: string;
  towards?: Partial<Titles>;
  platform?: string;
  /** Milliseconds since 1970, with the words of the source when it gives no time. */
  time?: number;
  label?: Partial<Titles>;
  /** Comes from observations and not from the timetable. */
  monitored?: boolean;
  arrives?: true;
  stopped?: true;
  /** Which of the two calls of a loop at this stop. */
  visit?: number;
  position?: Point;
  load?: 'seats' | 'standing' | 'full';
  vehicle?: 'single' | 'double' | 'bendy';
  accessible?: boolean;
  cars?: number;
  via?: string;
  special?: true;
  remark?: Partial<Titles>;
}
export interface LiveBoard {
  updated: number;
  rows: LiveCall[];
  delayed?: true;
  message?: string;
  /** The source has no answer, which does not mean that nothing comes. */
  unknown?: true;
}

export interface LiveTrain {
  number: string;
  kind: string;
  direction?: string;
  from: string;
  to?: string;
  origin?: string;
  destination?: string;
  /** Seconds. */
  delay: number;
  updated: number;
}
export interface LiveTrains {
  updated: number;
  trains: LiveTrain[];
}

export interface LiveNotice {
  kind: 'service' | 'lift' | 'crowd';
  /** Codes of the lines it is about. */
  lines?: string[];
  /** A place of the network. */
  place?: string;
  normal?: true;
  level?: 'low' | 'medium' | 'high';
  text?: Partial<Titles>;
  published?: number;
  until?: number;
}
export interface LiveStatus {
  updated: number;
  notices: LiveNotice[];
}
