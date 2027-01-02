import { ArrowLeftRightIcon } from '@mokiea/react/icon';
import { distancePrice, pricesBetween } from 'atlas-pipeline/transport/fare';
import type { FareTable, Place } from 'atlas-pipeline/transport/model';
import { isRide, type Journey, preferences, type Ride, type Walk } from 'atlas-pipeline/transport/plan';
import { useState } from 'react';
import { faresOf } from '../../transport/data.ts';
import { Waiting } from '../address.tsx';
import { useWords } from '../language.ts';
import { None } from '../none.tsx';
import { Go } from '../panel.tsx';
import { Timetable } from './board.tsx';
import { useLoaded } from './hooks.ts';
import {
  clock,
  LineMark,
  lineRoute,
  lineTitle,
  money,
  operatorNames,
  placeRoute,
  type Props,
  headed,
} from './parts.tsx';
import { isDirectOnly } from './view.ts';

const minutes = (seconds: number) => Math.max(1, Math.ceil(seconds / 60));

function Swap({ route, go }: Pick<Props, 'route' | 'go'>) {
  const { transport: l } = useWords();
  return (
    <button
      type="button"
      title={l.swap}
      aria-label={l.swap}
      onClick={() => go({ ...route, stop: route.to, to: route.stop, run: undefined, exit: undefined })}
    >
      <ArrowLeftRightIcon size={17} />
    </button>
  );
}

/** What it costs: by distance along the journey, between the two places, or for each boarding. */
function Fares({ view, journey, from, to }: Props & { journey?: Journey; from: Place; to: Place }) {
  const words = useWords();
  const { transport: l } = words;
  const { net, day } = view;
  const asked = useLoaded(net.has('fares') ? `fares ${net.entry.id}` : undefined, () => faresOf(net.entry));
  const [chosen, choose] = useState('');
  if (!net.has('fares')) return null;
  if (!asked.value) return asked.failed ? <Waiting {...asked} /> : null;
  const tables = asked.value.filter(({ from: begins }) => !begins || begins <= day);
  const rides = journey?.legs.filter(isRide) ?? [];
  const nameOf = ({ lines = [], operators }: FareTable) => {
    const known = lines.flatMap((id) => net.line(id) ?? []);
    if (known.length === 1) return lineTitle(net, known[0], words);
    if (known.length) return [...new Set(known.map(({ mode }) => l.modes[mode]))].join(' · ');
    return operatorNames(net, operators, words);
  };
  const along = tables.flatMap((table) => {
    const price = journey && distancePrice(net, table, journey, day);
    return price === undefined ? [] : [money(price, table.currency, words)];
  });
  const between = pricesBetween(net, tables, from.id, to.id);
  const boarding = rides.flatMap((ride) =>
    tables.flatMap((table) => {
      const rate = table.boarding?.[ride.line];
      const line = net.line(ride.line);
      return rate && line ? [{ table, rate, name: lineTitle(net, line, words) }] : [];
    }),
  );
  const rows = [
    ...between.map(({ table, rate }) => ({
      table,
      rate,
      name: table.flat ? `${nameOf(table)} · ${l.flat}` : nameOf(table),
    })),
    ...boarding,
  ];
  const products = [...new Set(rows.flatMap(({ table }) => table.products))];
  const product = products.includes(chosen) ? chosen : products[0];
  const apart = journey?.legs.some((leg) => !isRide(leg) && leg.paid === false && leg.kind === 'transfer');
  return (
    <section>
      <h2>{l.fares}</h2>
      {along.map((price) => (
        <p key={price} className="rail-note">
          {l.estimatedFare} · {price}
        </p>
      ))}
      {products.length > 1 && (
        <div className="rail-date">
          <select aria-label={l.fares} value={product} onChange={(event) => choose(event.target.value)}>
            {products.map((name) => (
              <option key={name} value={name}>
                {l.products[name] ?? name}
              </option>
            ))}
          </select>
        </div>
      )}
      {rows.length > 0 && (
        <ul className="rows">
          {rows.map(({ table, rate, name }, i) => {
            const price = rate[table.products.indexOf(product)];
            return (
              <li key={i}>
                <div>
                  <b>{name}</b>
                  <small>{price ? money(price, table.currency, words) : l.noFare}</small>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {!rows.length && !along.length && <p className="rail-note">{l.noFare}</p>}
      {rows.length > 0 && <p className="rail-note">{l.fareNote}</p>}
      {apart && <p className="rail-note">{l.separate}</p>}
    </section>
  );
}

function RideStep({ view, route, go, ride }: Props & { ride: Ride }) {
  const words = useWords();
  const { transport: l, field } = words;
  const { net } = view;
  const line = net.line(ride.line);
  const pattern = net.pattern(ride.pattern);
  const [from, to] = [ride.calls[0], ride.calls.at(-1)!].map((id) => net.place(id)?.[field] ?? id);
  const towards = pattern && headed(net, pattern, field);
  const timed = ride.board !== undefined && ride.alight !== undefined;
  return (
    <Go go={go} to={lineRoute(route, ride.line, ride.pattern)}>
      {line && <LineMark line={line} />}
      <div>
        {timed && <time>{clock(ride.board!)}</time>} {from}
        <br />
        {timed && <time>{clock(Math.ceil(ride.alight! / 60) * 60)}</time>} {to}
        <small>
          {[
            line && !line.sign && lineTitle(net, line, words),
            pattern && !pattern.both && towards && `→ ${towards}`,
            l.stops(ride.calls.length - 1),
            !timed && l.about(minutes(ride.seconds)),
            ride.through && l.sameTrain,
          ]
            .filter(Boolean)
            .join(' · ')}
        </small>
      </div>
    </Go>
  );
}

function WalkStep({ view, route, go, walk }: Props & { walk: Walk }) {
  const { transport: l, field } = useWords();
  const { from, to, metres, seconds, exit, entry, stepFree, indoor, paid, kind } = walk;
  const { net } = view;
  return (
    <Go go={go} to={{ ...placeRoute(route, to), exit: entry }}>
      <div>
        {l.walk} {l.metres(metres)} · {l.about(minutes(seconds))}
        <br />
        {net.place(from)?.[field]} {exit} → {net.place(to)?.[field]} {entry}
        <small>
          {[stepFree && l.stepFree, indoor && l.underground, kind === 'transfer' && paid === false && l.leaveGates]
            .filter(Boolean)
            .join(' · ')}
        </small>
      </div>
    </Go>
  );
}

/** The ways from one place to another, or the trains between them where nothing tells how to change. */
export function JourneyPage(props: Props & { from: Place; to: Place }) {
  const { transport: l } = useWords();
  const { view, route, go, from, to } = props;
  const { net, journeys, journey, sort } = view;
  if (isDirectOnly(net.entry))
    return (
      <>
        <nav className="rail-actions">
          <Swap route={route} go={go} />
        </nav>
        <Timetable key={`${from.id} ${to.id}`} {...props} />
      </>
    );
  const timed = net.entry.timetables.some(({ only, trips }) => !only && trips);
  const border = journey?.legs.some(
    (leg) => !isRide(leg) && (net.place(leg.from)?.border || net.place(leg.to)?.border),
  );
  const names = ({ legs }: Journey) =>
    legs
      .filter(isRide)
      .map(({ line }) => net.line(line)?.sign ?? net.line(line)?.name ?? '')
      .join(' → ') || l.walk;
  return (
    <>
      <nav className="rail-actions">
        <Swap route={route} go={go} />
        {preferences.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={sort === name}
            onClick={() => go({ ...route, sort: name, run: undefined })}
          >
            {name === 'fast' && !timed ? l.suggested : l.sorts[name]}
          </button>
        ))}
      </nav>
      {!journeys.value ? (
        <Waiting {...journeys} />
      ) : !journey ? (
        <None>{timed ? l.noJourney : l.noRoute}</None>
      ) : (
        <>
          {journeys.value.length > 1 && (
            <nav className="rail-actions trip-options">
              {journeys.value.map((option, i) => (
                <button
                  key={i}
                  type="button"
                  aria-pressed={option === journey}
                  onClick={() => go({ ...route, run: String(i) })}
                >
                  <b>
                    {option.end === undefined
                      ? l.about(minutes(option.seconds))
                      : clock(Math.ceil(option.end / 60) * 60)}
                  </b>
                  <small>{names(option)}</small>
                </button>
              ))}
            </nav>
          )}
          <h2>
            {[
              journey.end === undefined ? l.about(minutes(journey.seconds)) : l.minutes(minutes(journey.seconds)),
              journey.walking > 0 && `${l.walk} ${l.metres(journey.walking)}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </h2>
          <ol className="trip-steps">
            {journey.legs.map((leg, i) => (
              <li key={i}>{isRide(leg) ? <RideStep {...props} ride={leg} /> : <WalkStep {...props} walk={leg} />}</li>
            ))}
          </ol>
          <p className="rail-note">{timed ? l.timedNote : l.untimedNote}</p>
          {border && <p className="rail-note">{l.border}</p>}
          {journey.legs.some((leg) => isRide(leg) && net.entry.supplement?.includes(net.line(leg.line)!.mode)) && (
            <p className="rail-note">{l.supplement}</p>
          )}
        </>
      )}
      <Fares {...props} journey={journey} />
    </>
  );
}
