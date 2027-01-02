import { daySeconds } from 'atlas-pipeline/transport/calendar';
import { plan, type Query } from 'atlas-pipeline/transport/plan';
import { entriesFor } from 'atlas-pipeline/transport/timetable';
import { inTurn, frequenciesOn, linksOf, openNetwork, windowsOf } from './data.ts';

export type PlanQuery = Query & { network: string };
const horizon = 4 * 3600;

async function answer({ network, ...query }: PlanQuery) {
  const { date, time } = query;
  const net = await openNetwork(network);
  /* A timetable of a part of a network would leave out every ride on the rest of it. */
  const whole = net.entry.timetables.filter(({ only }) => !only);
  const entries = entriesFor(whole, date, undefined, Math.max(daySeconds, time + horizon));
  const [links, trips, posted] = await Promise.all([
    linksOf(net.entry),
    inTurn(entries, (entry) => windowsOf(net, entry, time, time + horizon)),
    entries.some(({ frequency }) => frequency) ? frequenciesOn(net, date) : [],
  ]);
  return plan(net, links, [...trips.flat(), ...posted], query);
}

addEventListener('message', ({ data }: MessageEvent<PlanQuery>) => {
  answer(data).then(
    (journeys) => postMessage(journeys),
    () => postMessage(null),
  );
});
