import { arrivelah } from './arrivelah.ts';
import type { Format } from './format.ts';
import { mtrNextTrain } from './mtr-next-train.ts';
import { odptStatus, odptTrains } from './odpt.ts';
import { tdTrafficNews } from './td-traffic-news.ts';

/** By the name that the manifest of a network gives the format of its feed. */
export const formats: Record<string, Format> = {
  arrivelah,
  'mtr-next-train': mtrNextTrain,
  'td-traffic-news': tdTrafficNews,
  'odpt-status': odptStatus,
  'odpt-trains': odptTrains,
};
