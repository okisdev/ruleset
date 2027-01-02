import { ChevronLeftIcon, ChevronRightIcon } from '@mokiea/react/icon';
import { tripKey } from 'atlas-pipeline/transport/model';
import { otherDay } from 'atlas-pipeline/transport/timetable';
import type { FoundTrip } from '../../transport/data.ts';
import { Waiting } from '../address.tsx';
import { useWords } from '../language.ts';
import { None } from '../none.tsx';
import { Go } from '../panel.tsx';
import { within } from '../route.ts';
import { clock, LineRow, lineRoute, localOf, More, placeRoute, type Props } from './parts.tsx';
import { type PlayerProps, TripPlayer } from './player.tsx';
import { coverage } from './view.ts';

const mostOthers = 10;
/** An arrival and a departure closer than this are one time on a timetable. */
const brief = 60;

/** The days next to this one on which the same trip runs. */
function Days({ view, route, go, found }: Props & { found: FoundTrip }) {
  const { transport: l } = useWords();
  const { day, trips } = view;
  const same = trips.value!.filter(({ book }) => book === found.book).map(({ trip }) => trip);
  const [before, after] = ([-1, 1] as const).map((step) => otherDay(found.book, same, day, step));
  const to = (date: string) => go({ ...route, day: date });
  return (
    <nav className="rail-actions">
      <button type="button" disabled={!before} onClick={() => to(before!)}>
        <ChevronLeftIcon size={16} />
        {before ?? l.previous}
      </button>
      <button type="button" disabled={!after} onClick={() => to(after!)}>
        {after ?? l.next}
        <ChevronRightIcon size={16} />
      </button>
    </nav>
  );
}

/** One trip with its calls, the track under it and the other trips of its number. */
export function TripPage(props: Props & PlayerProps) {
  const words = useWords();
  const { transport: l, field } = words;
  const { view, route, go } = props;
  const { net, trips, found, sections } = view;
  if (!trips.value) return <Waiting {...trips} />;
  const range = coverage(net.entry);
  if (!found)
    return (
      <>
        <None>{l.notToday}</None>
        {range && view.day !== range.to && (
          <nav className="chips">
            <Go go={go} to={{ ...route, day: range.to }}>
              {l.lastDate}
            </Go>
          </nav>
        )}
      </>
    );
  const { book, trip, pattern, runs } = found;
  const times = book.times(trip);
  const last = pattern.calls.length - 1;
  const path = pattern.path ?? [];
  const known = path.filter((number) => number !== null).length;
  const others = trips.value.filter((other) => other !== found && other.runs === runs).slice(0, mostOthers);
  const ends = (calls: string[]) => [calls[0], calls.at(-1)!].map((id) => net.place(id)?.[field] ?? id).join(' → ');
  const lines = [
    ...new Set([...pattern.lines, ...[...(sections?.values() ?? [])].flatMap((section) => section.lines)]),
  ].flatMap((id) => net.line(id) ?? []);
  const label = (i: number) => {
    const [arrives, departs] = [times[2 * i], times[2 * i + 1]];
    if (i === 0) return clock(departs);
    if (i === last || departs - arrives < brief) return clock(arrives);
    return l.range(clock(arrives), clock(departs));
  };
  return (
    <>
      <Days {...props} found={found} />
      {!runs && <p className="rail-note">{l.notToday}</p>}
      {others.length > 0 && (
        <More title={`${l.otherTimes} · ${others.length}`}>
          <ul className="rows">
            {others.map((other) => (
              <li key={[tripKey(other.trip), other.trip[1], other.trip[4]].join(' ')}>
                <Go go={go} to={within(route, { trip: tripKey(other.trip), stop: other.pattern.calls[0] })}>
                  <b>{ends(other.pattern.calls)}</b>
                  <small>{clock(other.trip[4])}</small>
                </Go>
              </li>
            ))}
          </ul>
        </More>
      )}
      {known > 0 && sections && <TripPlayer key={`${tripKey(trip)} ${view.day}`} {...props} found={found} />}
      {net.has('motion') && <p className="rail-note">{!known ? l.noTrack : known < last ? l.gaps : l.route}</p>}
      <ol className="rows rail-calls connections">
        {pattern.calls.map((id, i) => {
          const place = net.place(id);
          const local = place && localOf(place, words);
          return (
            <li key={i}>
              <Go go={go} to={placeRoute(route, id)}>
                <span>{label(i)}</span>
                <b>
                  {place?.[field] ?? id}
                  {local && <em>{local}</em>}
                </b>
                {place && net.signs(place)[0] && <small>{net.signs(place)[0]}</small>}
              </Go>
              {known > 0 && path[i] === null && <span className="rail-gap">{l.noTrack}</span>}
            </li>
          );
        })}
      </ol>
      {lines.length > 0 && (
        <More title={`${l.usedLines} · ${lines.length}`}>
          <ul className="rows connections">
            {lines.map((line) => (
              <li key={line.id}>
                <LineRow net={net} line={line} to={lineRoute(route, line.id)} go={go} />
              </li>
            ))}
          </ul>
        </More>
      )}
    </>
  );
}
