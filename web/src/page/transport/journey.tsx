import { titleOf } from 'atlas-pipeline/languages';
import { IconButton } from '@mokiea/react/button';
import { ArrowLeftRightIcon } from '@mokiea/react/icon';
import { distancePrice, pricesBetween } from 'atlas-pipeline/transport/fare';
import type { FareTable, Place } from 'atlas-pipeline/transport/model';
import { isRide, type Journey, preferences, type Ride, type Walk } from 'atlas-pipeline/transport/plan';
import { type CSSProperties, useState } from 'react';
import { faresOf } from '../../transport/data.ts';
import { Waiting } from '../address.tsx';
import { useWords } from '../language.ts';
import { None } from '../none.tsx';
import { Go } from '../panel.tsx';
import { Timetable } from './board.tsx';
import { useLoaded } from './hooks.ts';
import {
  clock,
  headed,
  Item,
  LineMark,
  lineRoute,
  lineTitle,
  money,
  operatorNames,
  placeRoute,
  type Props,
} from './parts.tsx';
import { isDirectOnly } from './view.ts';

const minutes = (seconds: number) => Math.max(1, Math.ceil(seconds / 60));

export function Swap({ route, go }: Pick<Props, 'route' | 'go'>) {
  const { transport: l } = useWords();
  return (
    <IconButton
      label={l.swap}
      size="sm"
      icon={<ArrowLeftRightIcon />}
      onClick={() => go({ ...route, stop: route.to, to: route.stop, run: undefined, exit: undefined })}
    />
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
      <h2>{[l.fares, ...along.map((price) => `${l.estimatedFare} ${price}`)].join(' · ')}</h2>
      {products.length > 1 && (
        <nav className="tools">
          {products.map((name) => (
            <button key={name} type="button" aria-pressed={name === product} onClick={() => choose(name)}>
              {l.products[name] ?? name}
            </button>
          ))}
        </nav>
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
      {!rows.length && !along.length && <p className="note">{l.noFare}</p>}
      {(rows.length > 0 || apart) && (
        <p className="note">{[rows.length > 0 && l.fareNote, apart && l.separate].filter(Boolean).join(' ')}</p>
      )}
    </section>
  );
}

/** One leg as a block along the journey, as long as it takes. */
function RideStep({ view, route, go, ride }: Props & { ride: Ride }) {
  const words = useWords();
  const { transport: l, tag } = words;
  const { net } = view;
  const line = net.line(ride.line);
  const pattern = net.pattern(ride.pattern);
  const [from, to] = [ride.calls[0], ride.calls.at(-1)!].map((id) => titleOf(net.place(id), tag) ?? id);
  const towards = pattern && headed(net, pattern, tag);
  const timed = ride.board !== undefined && ride.alight !== undefined;
  return (
    <Go go={go} to={lineRoute(route, ride.line, ride.pattern)}>
      <i aria-hidden />
      <span>
        {line && <LineMark line={line} />}
        {pattern && !pattern.both && towards && ` ${l.toward(towards)}`}
      </span>
      <b>
        {timed && <time>{clock(ride.board!)}</time>} {from}
      </b>
      <b>
        {timed && <time>{clock(Math.ceil(ride.alight! / 60) * 60)}</time>} {to}
      </b>
      <small>
        {[
          line && !line.sign && lineTitle(net, line, words),
          l.stops(ride.calls.length - 1),
          timed ? l.minutes(minutes(ride.alight! - ride.board!)) : l.about(minutes(ride.seconds)),
          ride.through && l.sameTrain,
        ]
          .filter(Boolean)
          .join(' · ')}
      </small>
    </Go>
  );
}

function WalkStep({ view, route, go, walk }: Props & { walk: Walk }) {
  const { transport: l, tag } = useWords();
  const { from, to, metres, seconds, exit, entry, stepFree, indoor, paid, kind } = walk;
  const { net } = view;
  return (
    <Go go={go} to={{ ...placeRoute(route, to), exit: entry }}>
      <i aria-hidden />
      <span>
        {l.walk} {l.metres(metres)}
      </span>
      <b>{[titleOf(net.place(from), tag), exit].filter(Boolean).join(' ')}</b>
      <b>{[titleOf(net.place(to), tag), entry].filter(Boolean).join(' ')}</b>
      <small>
        {[
          l.about(minutes(seconds)),
          stepFree && l.stepFree,
          indoor && l.underground,
          kind === 'transfer' && paid === false && l.leaveGates,
        ]
          .filter(Boolean)
          .join(' · ')}
      </small>
    </Go>
  );
}

/** The ways from one place to another, or the trains between them where nothing tells how to change. */
export function JourneyPage(props: Props & { from: Place; to: Place }) {
  const { transport: l, tag } = useWords();
  const { view, route, go, from, to } = props;
  const { net, journeys, journey, sort } = view;
  if (isDirectOnly(net.entry)) return <Timetable key={`${from.id} ${to.id}`} {...props} />;
  const timed = net.entry.timetables.some(({ only, trips }) => !only && trips);
  const names = ({ legs }: Journey) =>
    legs
      .filter(isRide)
      .map(({ line }) => net.line(line)?.sign ?? titleOf(net.line(line), tag) ?? '')
      .join(' → ') || l.walk;
  const length = ({ end, seconds }: Journey) =>
    end === undefined ? l.about(minutes(seconds)) : l.minutes(minutes(seconds));
  const notes = journey && [
    timed ? l.timedNote : l.untimedNote,
    journey.legs.some((leg) => !isRide(leg) && (net.place(leg.from)?.border || net.place(leg.to)?.border)) && l.border,
    journey.legs.some((leg) => isRide(leg) && net.entry.supplement?.includes(net.line(leg.line)!.mode)) && l.supplement,
  ];
  return (
    <>
      <div className="ways">
        <nav className="tools">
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
        {journey && journeys.value && (
          <nav className="options">
            {journeys.value.map((option, i) => (
              <button
                key={i}
                type="button"
                aria-pressed={option === journey}
                onClick={() => go({ ...route, run: String(i) })}
              >
                <b>{length(option)}</b>
                <small>
                  {[
                    option.end !== undefined && l.arriving(clock(Math.ceil(option.end / 60) * 60)),
                    names(option),
                    option.walking > 0 && `${l.walk} ${l.metres(option.walking)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </button>
            ))}
          </nav>
        )}
      </div>
      {!journeys.value ? (
        <Waiting {...journeys} />
      ) : !journey ? (
        <None>{timed ? l.noJourney : l.noRoute}</None>
      ) : (
        <>
          <ol className="legs">
            {journey.legs.map((leg, i) => {
              const color = isRide(leg) ? net.line(leg.line)?.color : undefined;
              return (
                <Item
                  key={i}
                  data-stage={isRide(leg) ? undefined : 'walk'}
                  style={{ '--share': leg.seconds, ...(color ? { '--line': color } : {}) } as CSSProperties}
                >
                  {isRide(leg) ? <RideStep {...props} ride={leg} /> : <WalkStep {...props} walk={leg} />}
                </Item>
              );
            })}
          </ol>
          <p className="note">{notes!.filter(Boolean).join(' ')}</p>
        </>
      )}
      <Fares {...props} journey={journey} />
    </>
  );
}
