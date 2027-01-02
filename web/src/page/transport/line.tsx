import type { Line, ListedTrains, Pattern } from 'atlas-pipeline/transport/model';
import { hoursAt, intervalsOn } from 'atlas-pipeline/transport/timetable';
import { useMemo } from 'react';
import { booksAt, faresOf, frequenciesOn } from '../../transport/data.ts';
import { branchesOf } from '../../transport/draw.ts';
import { coded } from '../../transport/live.ts';
import { Waiting } from '../address.tsx';
import { Reference } from '../guide.tsx';
import { useWords } from '../language.ts';
import { Go } from '../panel.tsx';
import { within } from '../route.ts';
import { useLoaded } from './hooks.ts';
import { Badge, clock, LineRow, lineRoute, money, More, PlaceRow, placeRoute, type Props } from './parts.tsx';
import { Status } from './status.tsx';
import type { OpenView } from './view.ts';

const mostTrains = 25;

function Lines({ title, lines, notes, view, route, go }: Props & { title: string; lines: Line[]; notes?: boolean }) {
  if (!lines.length) return null;
  return (
    <More title={`${title} · ${lines.length}`}>
      <ul className="rows connections">
        {lines.map((line) => (
          <li key={line.id}>
            <LineRow net={view.net} line={line} to={lineRoute(route, line.id)} go={go} />
            {notes && line.note && <p className="rail-note">{line.note}</p>}
          </li>
        ))}
      </ul>
    </More>
  );
}

/** Where its trains are now, as far as the source tells. */
function Trains({ view, route, go }: Props) {
  const words = useWords();
  const { transport: l, field } = words;
  const { net, line, trains } = view;
  if (!trains.value || !line) return null;
  const { trains: list } = trains.value;
  const at = (code?: string) => coded(net, 'trains', code);
  return (
    <More title={`${l.trainsNow} · ${list.length}`}>
      {!list.length && <p>{l.noTrains}</p>}
      <ul className="rows connections">
        {list.slice(0, mostTrains).map(({ number, kind, from, to, destination, delay }) => {
          const [place, next] = [at(from), at(to)];
          const where = [place?.[field], next?.[field]].filter(Boolean).join(' → ');
          const row = (
            <>
              <Badge color={line.color}>{number}</Badge>
              <b>
                {at(destination)?.[field] ?? kind}
                <em>{[kind, where].filter(Boolean).join(' · ')}</em>
              </b>
              {delay >= 60 && <small>{l.delayed(Math.round(delay / 60))}</small>}
            </>
          );
          return (
            <li key={number + from}>
              {place ? (
                <Go go={go} to={placeRoute(route, place.id)}>
                  {row}
                </Go>
              ) : (
                <div>{row}</div>
              )}
            </li>
          );
        })}
      </ul>
    </More>
  );
}

/** The timetables of a pattern: every one of its trips calls at its first stop. */
function useHours({ net, day }: OpenView, pattern: Pattern) {
  const [first] = pattern.calls;
  const timed = net.entry.timetables.some(({ only }) => !only || only.includes(first));
  const asked = useLoaded(timed ? [net.entry.id, pattern.id, day].join(' ') : undefined, async () => {
    const [own, posted] = await Promise.all([booksAt(net, [first], day), frequenciesOn(net, day)]);
    return [...new Set([...own, ...posted])];
  });
  const rows = useMemo(
    () =>
      pattern.calls.map((_, i) => {
        const hours = (asked.value ?? []).flatMap((book) => hoursAt(book, pattern.id, i, day) ?? []);
        return hours.length
          ? { first: Math.min(...hours.map(({ first }) => first)), last: Math.max(...hours.map(({ last }) => last)) }
          : undefined;
      }),
    [asked.value, pattern, day],
  );
  const bands = useMemo(
    () => (asked.value ?? []).flatMap((book) => intervalsOn(book, pattern.id, day)),
    [asked.value, pattern, day],
  );
  return { timed, asked, rows, bands };
}

/** Trains that only have a number and weekdays, towards the last stop and back to the first one. */
function Numbered({ trains, ends }: { trains: ListedTrains; ends: [string, string] }) {
  const { guide: l, tag, comma } = useWords();
  const weekday = new Intl.DateTimeFormat(tag, { weekday: 'short', timeZone: 'UTC' });
  return (
    <More title={`${l.trains} · ${trains.from}`}>
      {[trains.forward, trains.back].map(
        (list, i) =>
          list && (
            <div key={ends[i]}>
              <h2>{l.toward(ends[i])}</h2>
              {[...Map.groupBy(list, ({ days }) => days?.join('') ?? '1234567')].map(([days, rows]) => (
                <p key={days}>
                  {Array.from(days, (day) => weekday.format(Date.UTC(2024, 0, Number(day)))).join(comma)} ·{' '}
                  {rows.map(({ number }) => number).join(comma)}
                </p>
              ))}
            </div>
          ),
      )}
    </More>
  );
}

function Calls(props: Props & { line: Line; pattern: Pattern }) {
  const words = useWords();
  const { transport: l, field } = words;
  const { view, route, go, line, pattern } = props;
  const { net } = view;
  const { timed, asked, rows, bands } = useHours(view, pattern);
  const fares = useLoaded(net.has('fares') ? net.entry.id : undefined, () => faresOf(net.entry));
  const posted = fares.value?.flatMap(({ currency, boarding }) => {
    const price = boarding?.[line.id]?.[0];
    return price ? [money(price, currency, words)] : [];
  })[0];
  const title = (id: string) => net.place(id)?.[field] ?? id;
  const choices = net.patternsOf(line.id);
  const known = rows.some(Boolean);
  const steps = bands.map(([, , , least, most = least]) => [least, most]).flat();
  return (
    <>
      {choices.length > 1 && (
        <div className="rail-date">
          <select
            aria-label={l.direction}
            value={pattern.id}
            onChange={(event) => go(lineRoute(route, line.id, event.target.value))}
          >
            {choices.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice[field] && choice[field] !== line[field] && `${choice[field]} · `}
                {title(choice.calls[0])} {choice.both ? '↔' : '→'} {title(choice.calls.at(-1)!)} ({choice.calls.length})
              </option>
            ))}
          </select>
        </div>
      )}
      <p className="rail-note">
        {[
          l.stops(pattern.calls.length),
          ...(pattern.distance ? [`${pattern.distance.at(-1)!.toLocaleString(words.tag)} km`] : []),
          ...(posted ? [`${l.posted} ${posted}`] : []),
          ...(pattern.partial ? [words.guide.partial] : []),
        ].join(' · ')}
      </p>
      {net.entry.supplement?.includes(line.mode) && <p className="rail-note">{l.supplement}</p>}
      {!timed && <p className="rail-note">{l.stopOrder}</p>}
      {timed && !asked.value && <Waiting {...asked} />}
      {asked.value && !known && !bands.length && <p className="rail-note">{l.wrongDate}</p>}
      {bands.length > 0 && (
        <More title={`${l.intervals} · ${l.interval(Math.min(...steps) / 60, Math.max(...steps) / 60)}`}>
          <ol className="floor-items">
            {bands.map(([, start, end, least, most], i) => (
              <li key={i}>
                {l.range(clock(start), clock(end))} · {l.interval(least / 60, most && most / 60)}
              </li>
            ))}
          </ol>
        </More>
      )}
      {known && <h2>{l.firstLast}</h2>}
      <ol className="rows rail-calls connections">
        {pattern.calls.map((id, i) => {
          const place = net.place(id);
          const hours = rows[i];
          return (
            place && (
              <li key={i}>
                <PlaceRow net={net} place={place} to={placeRoute(route, id)} go={go} mark={<i>{i + 1}</i>}>
                  {hours && `${clock(hours.first)} · ${clock(hours.last)}`}
                </PlaceRow>
              </li>
            )
          );
        })}
      </ol>
      {pattern.trains && (
        <Numbered trains={pattern.trains} ends={[title(pattern.calls.at(-1)!), title(pattern.calls[0])]} />
      )}
      {pattern.bound && (
        <p className="rail-note">
          {l.runsThrough} {title(pattern.bound)}
        </p>
      )}
    </>
  );
}

/** A service with its stops, a corridor with its services, or a line of track with its stations. */
export function LinePage(props: Props & { line: Line }) {
  const words = useWords();
  const { transport: l } = words;
  const { view, route, go, line } = props;
  const { net } = view;
  const pattern = view.pattern ?? branchesOf(net, line.id)[0];
  const over = (line.over ?? []).flatMap((id) => net.line(id) ?? []);
  const above = net.over(line.id);
  const stations = line.places?.flatMap((id) => net.place(id) ?? []) ?? [];
  return (
    <>
      {line.operators.length > 0 && (
        <nav className="chips">
          {line.operators.flatMap((id) => {
            const operator = net.operators.get(id);
            return operator ? (
              <Go key={id} go={go} to={within(route, { operator: id })}>
                {operator[words.field]}
              </Go>
            ) : (
              []
            );
          })}
        </nav>
      )}
      {(line.suspended || line.transitOnly) && (
        <p className="rail-note">
          {[line.suspended && l.suspended, line.transitOnly && words.guide.transit].filter(Boolean).join(' · ')}
        </p>
      )}
      <Status view={view} lines={[line]} />
      <Trains {...props} />
      {line.role === 'corridor' && (
        <>
          <p className="rail-note">{line.note ?? l.corridorNote}</p>
          <ul className="rows connections">
            {over.map((service) => (
              <li key={service.id}>
                <LineRow net={net} line={service} to={lineRoute(route, service.id)} go={go} />
              </li>
            ))}
          </ul>
        </>
      )}
      {pattern && <Calls {...props} pattern={pattern} />}
      {line.role === 'infrastructure' && (
        <>
          <p className="rail-note">
            {[
              ...(stations.length ? [l.stops(stations.length)] : []),
              ...(line.kilometers ? [`${line.kilometers.toLocaleString(words.tag)} km`] : []),
            ].join(' · ')}
          </p>
          <ol className="rows connections">
            {stations.map((place) => (
              <li key={place.id}>
                <PlaceRow net={net} place={place} to={placeRoute(route, place.id)} go={go} />
              </li>
            ))}
          </ol>
          <Lines {...props} title={l.services} lines={above} />
        </>
      )}
      {line.sources && line.checked && <Reference record={{ sources: line.sources, checked: line.checked }} />}
      {line.role === 'service' && (
        <>
          <Lines {...props} title={l.corridors} lines={above} notes />
          <Lines {...props} title={l.infrastructure} lines={over} />
        </>
      )}
    </>
  );
}
