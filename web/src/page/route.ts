import { useSyncExternalStore } from 'react';

/** Where the reader is. Each part narrows the one before, and any of them can stand alone. */
export interface Route {
  place?: string;
  area?: string;
  access?: string;
  kind?: string;
  type?: string;
  id?: string;
  /** The ID of an airport. */
  airport?: string;
  model?: string;
  airframe?: string;
  leg?: string;
  flight?: string;
  /** An open network of `catalog/transport/`. The parts up to `day` are only about it. */
  network?: string;
  stop?: string;
  /** Where the trip from the open stop goes. */
  to?: string;
  /** The brand that runs its lines. */
  operator?: string;
  line?: string;
  pattern?: string;
  /** The key or the number of a trip, which the files of the open stop hold. */
  trip?: string;
  /** Lines to compare on the map. */
  lines?: string;
  /** The open view of a page, or a mode of a network. The map shows what it is about. */
  layer?: string;
  sort?: string;
  /** Which of the ways to go there. */
  run?: string;
  exit?: string;
  spot?: string;
  at?: string;
  day?: string;
  /** The ID of a city. */
  city?: string;
  /** The ID of a station. */
  station?: string;
  /** A hotel of the open brand. */
  hotel?: string;
  /** A store of the open brand in the open place. */
  store?: string;
  /** The ID of a university or a hospital of the open place. */
  university?: string;
  hospital?: string;
  ip?: string;
  /** The digits of a phone number with its calling code. */
  number?: string;
  /** The SWIFT code of an institution. */
  bic?: string;
  /** The files of the directory, or the contact cards among them. It stands alone. */
  data?: string;
  /** The text of a search. It stands alone. */
  q?: string;
}
const PARTS = [
  'place',
  'area',
  'access',
  'kind',
  'type',
  'id',
  'airport',
  'model',
  'airframe',
  'leg',
  'flight',
  'network',
  'stop',
  'to',
  'operator',
  'line',
  'pattern',
  'trip',
  'lines',
  'layer',
  'sort',
  'run',
  'exit',
  'spot',
  'at',
  'day',
  'city',
  'station',
  'hotel',
  'store',
  'university',
  'hospital',
  'ip',
  'number',
  'bic',
  'data',
  'q',
] as const;

/** What an entry of the history knows about the ones around it. */
interface Mark {
  /** The entry before holds the results that led here. */
  found?: true;
  /** A search that began over another page, which is the entry before. */
  over?: true;
  /** The result that was opened. */
  at?: string;
  /** The open stop of a search for where a trip from it goes. */
  from?: Route;
}

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
addEventListener('popstate', notify);
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const hrefOf = (route: Route) => {
  const query = new URLSearchParams(PARTS.flatMap((part) => (route[part] ? [[part, route[part]]] : [])));
  return `${location.pathname}${query.size ? `?${query}` : ''}`;
};
export function routeNow(): Route {
  const values = new URLSearchParams(location.search);
  return Object.fromEntries(PARTS.flatMap((part) => (values.get(part) ? [[part, values.get(part)!]] : [])));
}
/** Another view of the open network at the same time. */
export const within = ({ network, day, at }: Route, part: Route = {}): Route => ({ network, day, at, ...part });
export const markNow = () => (history.state ?? {}) as Mark;

export function push(route: Route, mark: Mark = {}) {
  if (hrefOf(route) === `${location.pathname}${location.search}`) return;
  history.pushState(mark, '', hrefOf(route));
  notify();
}
export function replace(route: Route, mark: Mark = {}) {
  history.replaceState(mark, '', hrefOf(route));
  notify();
}

export function useRoute(): Route {
  useSyncExternalStore(subscribe, () => location.search);
  return routeNow();
}
