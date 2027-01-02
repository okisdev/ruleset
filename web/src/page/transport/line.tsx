import { textIn, titleOf } from 'atlas-pipeline/languages';
import type { Line, ListedTrains, Pattern } from 'atlas-pipeline/transport/model';
import { hoursAt, intervalsOn } from 'atlas-pipeline/transport/timetable';
import { type ReactNode, useMemo } from 'react';
import { booksAt, faresOf, frequenciesOn } from '../../transport/data.ts';
import { branchesOf } from '../../transport/draw.ts';
import { coded } from '../../transport/live.ts';
import { Waiting } from '../address.tsx';
import { Reference } from '../guide.tsx';
import { useWords } from '../language.ts';
import { None } from '../none.tsx';
import { Go } from '../panel.tsx';
import { within } from '../route.ts';
import { useLoaded } from './hooks.ts';
import {
  Badge,
  clock,
  Diagram,
  hourOf,
  Item,
  lineLit,
  LineRow,
  lineRoute,
  money,
  placeLit,
  placeRoute,
  type Props,
  type Step,
} from './parts.tsx';
import { Status } from './status.tsx';
import type { OpenView } from './view.ts';

function Lines({ title, lines, notes, view, route, go }: Props & { title?: string; lines: Line[]; notes?: boolean }) {
  if (!lines.length) return null;
  return (
    <section>
      {title && <h2>{title}</h2>}
      <ul className="rows">
        {lines.map((line) => (
          <Item key={line.id} lit={lineLit(line.id)}>
            <LineRow net={view.net} line={line} to={lineRoute(route, line.id)} go={go} />
            {notes && line.note && <p className="note">{line.note}</p>}
          </Item>
        ))}
      </ul>
    </section>
  );
}

/** Where its trains are now, as far as the source tells. */
function Trains({ view, route, go }: Props) {
  const words = useWords();
  const { transport: l, tag } = words;
  const { net, line, trains } = view;
  if (!trains.value || !line) return null;
  const { trains: list } = trains.value;
  const at = (code?: string) => coded(net, 'trains', code);
  if (!list.length) return <None>{l.noTrains}</None>;
  return (
    <ul className="rows">
      {list.map(({ number, kind, from, to, destination, delay }) => {
        const [place, next] = [at(from), at(to)];
        const row = (
          <>
            <Badge color={line.color}>{number}</Badge>
            <b>
              {titleOf(at(destination), tag) ?? kind}
              <em>
                {[kind, [titleOf(place, tag), titleOf(next, tag)].filter(Boolean).join(' → ')]
                  .filter(Boolean)
                  .join(' · ')}
              </em>
            </b>
            {delay >= 60 && <small>{l.delayed(Math.round(delay / 60))}</small>}
          </>
        );
        return (
          <Item key={number + from} lit={place && placeLit(place)}>
            {place ? (
              <Go go={go} to={placeRoute(route, place.id)}>
                {row}
              </Go>
            ) : (
              <div>{row}</div>
            )}
          </Item>
        );
      })}
    </ul>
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
    <div className="columns">
      {[trains.forward, trains.back].map(
        (list, i) =>
          list && (
            <section key={ends[i]}>
              <h2>
                {l.toward(ends[i])} · {trains.from}
              </h2>
              {[...Map.groupBy(list, ({ days }) => days?.join('') ?? '1234567')].map(([days, rows]) => (
                <p className="note" key={days}>
                  {Array.from(days, (day) => weekday.format(Date.UTC(2024, 0, Number(day)))).join(comma)} ·{' '}
                  {rows.map(({ number }) => number).join(comma)}
                </p>
              ))}
            </section>
          ),
      )}
    </div>
  );
}

const shownPattern = ({ net, pattern }: OpenView, line: Line) => pattern ?? branchesOf(net, line.id)[0];

/** Which way the line goes, and where it does not stop. */
function Direction({ view, route, go, line, children }: Props & { line: Line; children?: ReactNode }) {
  const { transport: l, tag } = useWords();
  const { net } = view;
  const pattern = shownPattern(view, line);
  const choices = net.patternsOf(line.id);
  const title = (id: string) => titleOf(net.place(id), tag) ?? id;
  return (
    <div className="tools">
      {choices.length > 1 && (
        <select
          aria-label={l.direction}
          value={pattern.id}
          onChange={(event) => go({ ...lineRoute(route, line.id, event.target.value), layer: route.layer })}
        >
          {choices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.names && textIn(choice.names, tag) !== titleOf(line, tag) && `${textIn(choice.names, tag)} · `}
              {title(choice.calls[0])} {choice.both ? '↔' : '→'} {title(choice.calls.at(-1)!)} ({choice.calls.length})
            </option>
          ))}
        </select>
      )}
      {children}
    </div>
  );
}

/** The stops in their order with the first and the last departure, and the trains between them. */
function Stops(props: Props & { line: Line; pattern: Pattern }) {
  const words = useWords();
  const { transport: l, tag } = words;
  const { view, route, go, line, pattern } = props;
  const { net, trains } = view;
  const { timed, asked, rows, bands } = useHours(view, pattern);
  const fares = useLoaded(net.has('fares') ? net.entry.id : undefined, () => faresOf(net.entry));
  const posted = fares.value?.flatMap(({ currency, boarding }) => {
    const price = boarding?.[line.id]?.[0];
    return price ? [money(price, currency, words)] : [];
  })[0];
  const known = rows.some(Boolean);
  const gaps = bands.map(([, , , least, most = least]) => [least, most]).flat();
  const running = new Map(
    (trains.value?.trains ?? []).flatMap(({ number, from, to }) => {
      const [at, next] = [from, to].map((code) => coded(net, 'trains', code)?.id);
      /* A train of the other direction is not on this diagram. */
      const i = at ? pattern.calls.indexOf(at) : -1;
      return i < 0 || (next && pattern.calls[i + 1] !== next) ? [] : [[i, { number, moving: !!next }] as const];
    }),
  );
  const facts = [
    l.stops(pattern.calls.length),
    pattern.distance && `${pattern.distance.at(-1)!.toLocaleString(words.tag)} km`,
    posted && `${l.posted} ${posted}`,
    gaps.length && l.interval(Math.min(...gaps) / 60, Math.max(...gaps) / 60),
    pattern.partial && words.guide.partial,
    pattern.bound && `${l.runsThrough} ${titleOf(net.place(pattern.bound), tag) ?? pattern.bound}`,
  ].filter(Boolean);
  return (
    <>
      <Direction {...props}>
        <span>{facts.join(' · ')}</span>
      </Direction>
      <Diagram
        route={route}
        go={go}
        color={pattern.color ?? line.color}
        steps={pattern.calls.map((id, i): Step => {
          const place = net.place(id);
          const hours = rows[i];
          return {
            id,
            place,
            train: running.get(i),
            under: (
              <>
                <span>{place && net.signs(place)[0]}</span>
                {hours && <span>{hourOf(hours.first)}</span>}
                {hours && <span>{hourOf(hours.last)}</span>}
              </>
            ),
          };
        })}
      />
      {known && <p className="note">{l.underStops}</p>}
      {!timed && <p className="note">{l.stopOrder}</p>}
      {asked.failed && <Waiting {...asked} />}
      {asked.value && !known && !bands.length && <p className="note">{l.wrongDate}</p>}
      {net.entry.supplement?.includes(line.mode) && <p className="note">{l.supplement}</p>}
    </>
  );
}

/** How often it runs through the day, and the numbers of its trains. */
function Frequency(props: Props & { line: Line; pattern: Pattern }) {
  const { transport: l, tag } = useWords();
  const { view, pattern } = props;
  const { net } = view;
  const { asked, bands } = useHours(view, pattern);
  const title = (id: string) => titleOf(net.place(id), tag) ?? id;
  return (
    <>
      <Direction {...props} />
      {!asked.value && !pattern.trains ? (
        <Waiting {...asked} />
      ) : bands.length ? (
        <>
          <h2>{l.intervals}</h2>
          <ul className="rows">
            {bands.map(([, start, end, least, most], i) => (
              <li key={i}>
                <div>
                  <b>{l.range(clock(start), clock(end))}</b>
                  <small>{l.interval(least / 60, most && most / 60)}</small>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : (
        !pattern.trains && <None>{l.wrongDate}</None>
      )}
      {pattern.trains && (
        <Numbered trains={pattern.trains} ends={[title(pattern.calls.at(-1)!), title(pattern.calls[0])]} />
      )}
    </>
  );
}

/** A service with its stops, a corridor with its services, or a line of track with its stations. */
export function LinePage(props: Props & { line: Line; open: string }) {
  const words = useWords();
  const { transport: l } = words;
  const { view, route, go, line, open } = props;
  const { net } = view;
  const pattern = shownPattern(view, line);
  const over = (line.over ?? []).flatMap((id) => net.line(id) ?? []);
  const above = net.over(line.id);
  const track = line.role === 'infrastructure';
  const stations = line.places ?? [];
  function body() {
    switch (open) {
      case 'stops':
        return pattern ? (
          <Stops {...props} pattern={pattern} />
        ) : (
          <>
            <div className="tools">
              <span>
                {[
                  stations.length && l.stops(stations.length),
                  line.kilometers && `${line.kilometers.toLocaleString(words.tag)} km`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
            <Diagram
              route={route}
              go={go}
              color={line.color}
              steps={stations.map((id) => {
                const place = net.place(id);
                return { id, place, under: <span>{place && net.signs(place)[0]}</span> };
              })}
            />
          </>
        );
      case 'services':
        return (
          <>
            <p className="note">{line.note ?? l.corridorNote}</p>
            <Lines {...props} lines={over} />
          </>
        );
      case 'trains':
        return <Trains {...props} />;
      case 'hours':
        return pattern ? <Frequency {...props} pattern={pattern} /> : null;
      case 'related':
        return (
          <div className="columns">
            <Lines {...props} title={track ? l.services : l.corridors} lines={above} notes={!track} />
            {!track && <Lines {...props} title={l.infrastructure} lines={over} />}
          </div>
        );
      case 'status':
        return <Status view={view} lines={[line]} />;
      default:
        return <None>{l.nothing}</None>;
    }
  }
  return (
    <>
      {body()}
      <footer>
        <nav className="chips">
          {line.operators.flatMap((id) => {
            const operator = net.operators.get(id);
            return operator ? (
              <Go key={id} go={go} to={within(route, { operator: id })}>
                {titleOf(operator, words.tag)}
              </Go>
            ) : (
              []
            );
          })}
        </nav>
        {line.sources && line.checked && <Reference record={{ sources: line.sources, checked: line.checked }} />}
      </footer>
    </>
  );
}
