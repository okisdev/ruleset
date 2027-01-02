import { titleOf } from 'atlas-pipeline/languages';
import { ChevronLeftIcon, ChevronRightIcon } from '@mokiea/react/icon';
import { tripKey } from 'atlas-pipeline/transport/model';
import { otherDay } from 'atlas-pipeline/transport/timetable';
import type { FoundTrip } from '../../transport/data.ts';
import { Waiting } from '../address.tsx';
import { useWords } from '../language.ts';
import { None } from '../none.tsx';
import { Go } from '../panel.tsx';
import { within } from '../route.ts';
import { clock, Diagram, hourOf, Item, lineLit, LineRow, lineRoute, type Props } from './parts.tsx';
import { coverage } from './view.ts';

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
    <>
      <button type="button" disabled={!before} onClick={() => to(before!)}>
        <ChevronLeftIcon size={16} />
        {before ?? l.previous}
      </button>
      <button type="button" disabled={!after} onClick={() => to(after!)}>
        {after ?? l.next}
        <ChevronRightIcon size={16} />
      </button>
    </>
  );
}

/** One trip with its calls, the track under it and the other trips of its number. */
export function TripPage(props: Props & { open: string }) {
  const words = useWords();
  const { transport: l, tag } = words;
  const { view, route, go, open } = props;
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
  const ends = (calls: string[]) =>
    [calls[0], calls.at(-1)!].map((id) => titleOf(net.place(id), tag) ?? id).join(' → ');
  if (open === 'others')
    return (
      <ul className="rows">
        {trips.value
          .filter((other) => other !== found && other.runs === runs)
          .map((other) => (
            <li key={[tripKey(other.trip), other.trip[1], other.trip[4]].join(' ')}>
              <Go go={go} to={within(route, { trip: tripKey(other.trip), stop: other.pattern.calls[0] })}>
                <b>{ends(other.pattern.calls)}</b>
                <small>{clock(other.trip[4])}</small>
              </Go>
            </li>
          ))}
      </ul>
    );
  if (open === 'lines')
    return (
      <ul className="rows">
        {[...new Set([...pattern.lines, ...[...(sections?.values() ?? [])].flatMap((section) => section.lines)])]
          .flatMap((id) => net.line(id) ?? [])
          .map((line) => (
            <Item key={line.id} lit={lineLit(line.id)}>
              <LineRow net={net} line={line} to={lineRoute(route, line.id)} go={go} />
            </Item>
          ))}
      </ul>
    );
  const track = !known ? l.noTrack : known < last ? l.gaps : l.route;
  return (
    <>
      <div className="tools">
        <Days {...props} found={found} />
        <span>{[!runs && l.notToday, net.has('motion') && track].filter(Boolean).join(' · ')}</span>
      </div>
      <Diagram
        route={route}
        go={go}
        color={net.line(pattern.lines[0])?.color}
        steps={pattern.calls.map((id, i) => {
          const place = net.place(id);
          const [arrives, departs] = [times[2 * i], times[2 * i + 1]];
          const both = i > 0 && i < last && departs - arrives >= brief;
          return {
            id,
            place,
            gap: known > 0 && path[i] === null,
            under: (
              <>
                <span>{hourOf(i ? arrives : departs)}</span>
                {both && <span>{hourOf(departs)}</span>}
                <span>{place && net.signs(place)[0]}</span>
              </>
            ),
          };
        })}
      />
    </>
  );
}
