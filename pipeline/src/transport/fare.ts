import type { FareTable, Rate } from './model.ts';
import type { Net } from './net.ts';
import { isRide, type Journey, type Ride } from './plan.ts';

export interface Price {
  table: FareTable;
  rate: Rate;
}

/** What the tables say about a ride between two places. A missing price is never a free ride. */
export function pricesBetween(net: Net, tables: FareTable[], from: string, to: string): Price[] {
  const [starts, goals] = [net.members(from), net.members(to)];
  const zonesOf = ({ zones = {} }: FareTable, ids: string[]) => [...new Set(ids.flatMap((id) => zones[id] ?? []))];
  const served = ({ operators = [], lines = [] }: FareTable, ids: string[]) =>
    net.linesAt(ids).some((line) => lines.includes(line.id) || line.operators.some((id) => operators.includes(id)));
  return tables.flatMap((table): Price[] => {
    if (table.flat) return served(table, starts) && served(table, goals) ? [{ table, rate: table.flat }] : [];
    if (!table.pairs) return [];
    for (const a of zonesOf(table, starts))
      for (const b of zonesOf(table, goals)) {
        const at = table.pairs[`${a}:${b}`] ?? table.pairs[`${b}:${a}`];
        if (at !== undefined) return [{ table, rate: table.rates![at] }];
      }
    return [];
  });
}

const close = 1e-9;
/** The number of a bus without the letter of its variant: 98 and 98A count as one service. */
const rootOf = (sign: string) => /^(\d+)[A-Z]+$/i.exec(sign.trim())?.[1] ?? sign.trim().toUpperCase();

/** What a journey costs where the price follows the distance. Undefined when a part of it is not known. */
export function distancePrice(
  net: Net,
  { from, distance: rules }: FareTable,
  { legs }: Journey,
  date: string,
): number | undefined {
  const rides = legs.filter(isRide);
  if (!rules || (from && date < from) || !rides.length) return;
  if (
    rides.some(
      (ride, i) => !(ride.kilometers > 0) || ride.board === undefined || (rides[i - 1]?.alight ?? 0) > ride.board,
    )
  )
    return;
  const kindOf = (ride: Ride) => net.pattern(ride.pattern)?.kind ?? '';
  const isRail = (ride: Ride) => net.line(ride.line)?.mode !== 'bus';
  const counted = (ride: Ride) => Math.min(ride.kilometers, rules.caps[kindOf(ride)] ?? Infinity);
  const extra = (ride: Ride) => rules.surcharges[kindOf(ride)] ?? 0;
  const price = (kilometers: number, surcharge: number) =>
    rules.bands.find(([most]) => most === null || kilometers <= most + close)![1] + surcharge;
  const joins = (before: Ride, ride: Ride, first: number, transfers: number) => {
    const { most, within, gap } = rules.transfers;
    const signOf = ({ line }: Ride) => rootOf(net.line(line)?.sign ?? line);
    const same = signOf(before) === signOf(ride);
    return (
      transfers < most &&
      ride.board! - first <= within &&
      ride.board! - before.alight! <= (isRail(before) && isRail(ride) ? gap.rail : gap.other) &&
      (isRail(before) || isRail(ride) || !same)
    );
  };
  let total = 0;
  let [first, kilometers, surcharge, transfers] = [rides[0].board!, counted(rides[0]), extra(rides[0]), 0];
  for (const [i, ride] of rides.entries()) {
    if (!i) continue;
    if (joins(rides[i - 1], ride, first, transfers)) {
      kilometers += counted(ride);
      surcharge = Math.max(surcharge, extra(ride));
      transfers++;
    } else {
      total += price(kilometers, surcharge);
      [first, kilometers, surcharge, transfers] = [ride.board!, counted(ride), extra(ride), 0];
    }
  }
  return total + price(kilometers, surcharge);
}
