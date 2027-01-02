import { textIn, textsOf, titleOf } from 'atlas-pipeline/languages';
import { plain } from 'atlas-pipeline/names';
import type { LiveCall } from 'atlas-pipeline/transport/live';
import { type Call, callsAt, callTime, distinct, inForce } from 'atlas-pipeline/transport/timetable';
import { type ReactNode, useMemo, useState } from 'react';
import { booksAt } from '../../transport/data.ts';
import { type Announced, callOf, coded, lineCoded } from '../../transport/live.ts';
import { Waiting } from '../address.tsx';
import { useWords } from '../language.ts';
import { None } from '../none.tsx';
import { Go } from '../panel.tsx';
import { within } from '../route.ts';
import { useMore } from '../stores.tsx';
import { useLoaded } from './hooks.ts';
import { Badge, clock, headed, Item, lineLit, LineMark, lineRoute, operatorNames, type Props, said } from './parts.tsx';
import { HoursNote, type Service, ServiceRows } from './services.tsx';
import { coverage, isDirectOnly, minutesTo, type OpenView } from './view.ts';

const fewNext = 12;
/** How many times a row shows before it is opened. */
const nextTimes = 3;
/** From here on a time of day says more than the minutes until then. */
const longWait = 60;
const sides = ['departures', 'arrivals', 'all'] as const;

/** What a feed calls a board, by the line it is about or by what stops there. */
function useLabels({ net, keys }: OpenView) {
  const { transport: l, tag } = useWords();
  return useMemo(() => {
    const named = keys.map((key) => lineCoded(net, 'boards', key.split('-')[0]));
    return new Map(
      keys.map((key, i) => {
        const place = coded(net, 'boards', key);
        const other = place && net.linesAt([place.id]).find((line) => !named.includes(line));
        return [key, titleOf(named[i], tag) ?? (other && l.modes[other.mode]) ?? titleOf(place, tag) ?? key];
      }),
    );
  }, [net, keys, tag, l]);
}

/** What comes next, as the operator announces it. */
export function LiveBoard({ view, route, go }: Props) {
  const words = useWords();
  const { transport: l, tag } = words;
  const { net, places, keys, open, pick, board, now } = view;
  const labels = useLabels(view);
  const { value } = board;
  const time = new Intl.DateTimeFormat(tag, { timeStyle: 'short', hourCycle: 'h23', timeZone: net.entry.timezone });
  const goalOf = ({ to, towards }: LiveCall) =>
    titleOf(coded(net, 'boards', to), tag) ?? said(towards, words) ?? to ?? '';
  const nextOf = (row: LiveCall) => {
    const call = callOf(net, places, row);
    return { pattern: call?.pattern, next: call?.pattern.calls[call.index + 1] };
  };
  const when = (row: LiveCall) => {
    const minutes = minutesTo(row, now);
    if (row.stopped) return l.suspended;
    if (minutes === undefined) return said(row.label, words) ?? '';
    return `${time.format(row.time)} · ${minutes ? l.minutes(minutes) : l.due}`;
  };
  const about = (row: LiveCall) =>
    [
      row.platform && l.platformAt(row.platform),
      row.via && l.via(titleOf(coded(net, 'boards', row.via), tag) ?? row.via),
      row.arrives && l.arrivals,
      row.cars && l.cars(row.cars),
      row.special && (said(row.remark, words) ?? l.special),
      row.load && l.loads[row.load],
      row.vehicle && l.vehicles[row.vehicle],
      row.accessible && l.accessible,
      row.monitored === false && l.scheduled,
    ]
      .filter(Boolean)
      .join(' · ');
  /** What every call of a row has in common, when a reader has to know it at a glance. */
  const common = <T,>(rows: Announced[], of: (row: Announced) => T | undefined) => {
    const first = of(rows[0]);
    return rows.every((row) => of(row) === first) ? first : undefined;
  };
  const serviceOf = (rows: Announced[]): Service => {
    const line = lineCoded(net, 'boards', rows[0].line);
    const { pattern, next } = nextOf(rows[0]);
    const platform = common(rows, (row) => row.platform);
    const via = common(rows, (row) => row.via);
    return {
      key: `${rows[0].line} ${goalOf(rows[0])} ${rows[0].key}`,
      lit: line && lineLit(line.id, pattern?.id),
      mark: line ? <LineMark line={line} /> : <Badge>{rows[0].line}</Badge>,
      goal: goalOf(rows[0]),
      about:
        [
          open.length > 1 && labels.get(rows[0].key) !== titleOf(line, tag) && labels.get(rows[0].key),
          platform && l.platformAt(platform),
          via && l.via(titleOf(coded(net, 'boards', via), tag) ?? via),
          common(rows, (row) => row.special) && l.special,
        ]
          .filter(Boolean)
          .join(' · ') || undefined,
      times: rows.slice(0, nextTimes).map((row) => {
        const minutes = minutesTo(row, now);
        const label = [when(row), about(row)].filter(Boolean).join(' · ');
        const flags = { planned: row.monitored === false, full: row.load === 'standing' || row.load === 'full', label };
        if (row.stopped) return { ...flags, text: l.suspended };
        if (minutes === undefined) return { ...flags, text: said(row.label, words) ?? '' };
        return minutes > longWait ? { ...flags, text: time.format(row.time) } : { ...flags, minutes };
      }),
      detail: () => (
        <>
          <ol>
            {rows.map((row, i) => (
              <li key={i}>
                <b>{when(row)}</b> {about(row)}
              </li>
            ))}
          </ol>
          {next && (
            <p>
              {l.nextStop} {titleOf(net.place(next), tag)}
            </p>
          )}
          {line && <HoursNote view={view} line={line.id} next={pattern?.both ? undefined : next} />}
          {line && (
            <Go go={go} to={lineRoute(route, line.id, pattern?.id)}>
              {l.wholeLine}
            </Go>
          )}
        </>
      ),
    };
  };
  const first = ([row]: Announced[]) => (row.stopped ? Infinity : (row.time ?? 0));
  const services = [
    ...Map.groupBy(value?.rows ?? [], (row) => `${row.line} ${goalOf(row)} ${open.length > 1 ? row.key : ''}`).values(),
  ]
    .map((rows) => rows.toSorted((a, b) => first([a]) - first([b])))
    .sort((a, b) => first(a) - first(b))
    .map(serviceOf);
  return (
    <>
      {keys.length > open.length && (
        <nav className="tools" aria-label={l.liveBoard}>
          {keys.map((name) => (
            <button key={name} type="button" aria-pressed={name === open[0]} onClick={() => pick(name)}>
              {labels.get(name)}
            </button>
          ))}
        </nav>
      )}
      {board.failed ? (
        <div className="tools">
          {l.noBoard}
          <button type="button" onClick={board.retry}>
            {words.retry}
          </button>
        </div>
      ) : !value ? (
        <Waiting {...board} />
      ) : (
        <>
          {value.delayed && <p className="note">{l.boardDelay}</p>}
          {value.messages.map((message) => (
            <p key={message} className="note">
              {message}
            </p>
          ))}
          {!value.messages.length && !value.rows.length && (
            <p className="note">{value.unknown ? l.unknownBoard : l.noArrival}</p>
          )}
          <ServiceRows services={services} />
          <p className="credit">
            {l.liveBoard} · {time.format(value.updated)}
            {value.partial && ` · ${l.partBoard}`}
          </p>
        </>
      )}
    </>
  );
}

/** When it is at the later one of two calls of the same trip. */
function timeAt({ book, trip, index, departs, arrives }: Call, later: number) {
  const steps = book.table.profiles[trip[3]];
  const begins = (departs ?? arrives!) - steps[2 * index + (departs === undefined ? 0 : 1)];
  return begins + steps[2 * later];
}
const tripLink = (route: Props['route'], stop: string, { key, day }: Call) =>
  within(route, { trip: key, stop, day, at: undefined });

/** All times of one service on a day, one line for each hour as on the board of a platform. */
function HourTable({
  calls,
  since,
  stop,
  route,
  go,
}: Pick<Props, 'route' | 'go'> & {
  calls: Call[];
  since?: number;
  stop: string;
}) {
  return (
    <dl className="hours">
      {[...Map.groupBy(calls, (call) => Math.floor(callTime(call) / 3600))].map(([hour, rows]) => (
        <div key={hour}>
          <dt>{String(hour % 24).padStart(2, '0')}</dt>
          <dd>
            {rows.map((call) => (
              <span
                key={[call.key, call.day, call.index].join(' ')}
                data-past={callTime(call) < (since ?? 0) || undefined}
              >
                <Go go={go} to={tripLink(route, stop, call)}>
                  {clock(callTime(call)).slice(3, 5)}
                </Go>
              </span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The trips that call at the open place by timetable, or those of them that go on to another place. Where trains are
 * known one by one each has a row, and elsewhere each line and direction has one.
 */
export function Timetable({ view, route, go, otherwise }: Props & { otherwise?: ReactNode }) {
  const words = useWords();
  const { transport: l, tag } = words;
  const { net, stop, places, day, today, at, time } = view;
  const single = isDirectOnly(net.entry);
  const goals = useMemo(() => view.to && single && new Set(net.members(view.to.id)), [net, view.to, single]);
  const [side, turn] = useState<(typeof sides)[number]>('departures');
  const [whole, show] = useState(false);
  const [text, type] = useState('');
  const asked = useLoaded(stop ? ['board', net.entry.id, stop.id, day].join(' ') : undefined, () =>
    booksAt(net, places, day),
  );
  const ends = (call: Call) => [call.pattern.calls[0], call.pattern.calls.at(-1)!].map((id) => net.place(id));
  const calls = useMemo(() => {
    const all = distinct((asked.value ?? []).flatMap((book) => callsAt(book, new Set(places), day)));
    return all
      .sort((a, b) => callTime(a) - callTime(b))
      .flatMap((call) => {
        const later = goals ? call.pattern.calls.findIndex((id, i) => i > call.index && goals.has(id)) : -1;
        return goals && later < 0 ? [] : [{ call, later }];
      });
  }, [asked.value, places, day, goals]);
  const timed = today || at !== undefined;
  const upcoming = timed && !whole;
  const wanted = plain(text.trim());
  const here = calls.filter(
    ({ call: { arrives, departs } }) =>
      goals || side === 'all' || (side === 'departures' ? departs : arrives) !== undefined,
  );
  const rows = here.filter(({ call }) => {
    const { trip, pattern } = call;
    if (upcoming && callTime(call) < time) return false;
    if (!wanted || upcoming) return true;
    return (
      trip[5]?.some((number) => plain(number).startsWith(wanted)) ||
      pattern.calls.some((id) => {
        const place = net.place(id);
        return place && textsOf(place).some((name) => plain(name).includes(wanted));
      })
    );
  });
  const { shown, more } = useMore(rows.length);
  if (!asked.value) return <Waiting {...asked} />;
  const range = coverage(net.entry);
  if (!asked.value.some((book) => inForce(book, day)))
    return (
      <>
        <p className="note">{l.wrongDate}</p>
        {range && (
          <nav className="chips">
            <Go go={go} to={{ ...route, day: range.to, at: undefined }}>
              {l.lastDate}
            </Go>
          </nav>
        )}
      </>
    );
  if (!calls.length) return goals ? <None>{l.noTrip}</None> : (otherwise ?? <None>{l.nothing}</None>);

  const choices = (
    <nav className="tools">
      {!goals &&
        sides.slice(0, single ? undefined : 2).map((name) => (
          <button key={name} type="button" aria-pressed={side === name} onClick={() => turn(name)}>
            {l[name]}
          </button>
        ))}
      {timed && (
        <button type="button" aria-pressed={whole} onClick={() => show(!whole)}>
          {l.fullDay}
        </button>
      )}
      {single && !upcoming && calls.length > fewNext && (
        <input
          className="field"
          type="search"
          aria-label={l.filter}
          placeholder={l.filter}
          value={text}
          onChange={(event) => type(event.target.value)}
        />
      )}
    </nav>
  );
  const arriving = side === 'arrivals' && !goals;
  const endOf = (call: Call) => (arriving ? titleOf(ends(call)[0], tag) : headed(net, call.pattern, tag));

  if (!single) {
    const services = [
      ...Map.groupBy(
        here.map(({ call }) => call),
        (call) => `${call.pattern.lines[0]} ${endOf(call)}`,
      ),
    ].map(([key, all]): Service & { first: number } => {
      const next = all.filter((call) => !timed || callTime(call) >= time);
      const range = l.range(clock(callTime(all[0])), clock(callTime(all.at(-1)!)));
      const call = next[0] ?? all.at(-1)!;
      const line = net.line(call.pattern.lines[0]);
      const after = call.pattern.calls[call.index + 1];
      const times = (upcoming ? next.slice(0, nextTimes) : []).map((other) => {
        const minutes = today ? Math.ceil((callTime(other) - time) / 60) : undefined;
        const label = clock(callTime(other));
        return minutes === undefined || minutes > longWait ? { text: label, label } : { minutes, label };
      });
      return {
        key,
        first: next.length ? callTime(call) : Infinity,
        lit: line && lineLit(line.id, call.pattern.id),
        mark: line ? <LineMark line={line} /> : null,
        goal: endOf(call),
        about: [
          line && !line.sign && titleOf(line, tag),
          !arriving && after && `${l.nextStop} ${titleOf(net.place(after), tag)}`,
        ]
          .filter(Boolean)
          .join(' · '),
        times: times.length ? times : [{ text: range, label: range, quiet: true }],
        detail: () => (
          <>
            <HourTable calls={all} since={timed ? time : undefined} stop={stop!.id} route={route} go={go} />
            {line && (
              <p>
                <Go go={go} to={lineRoute(route, line.id, call.pattern.id)}>
                  {l.wholeLine}
                </Go>
                {line.operators.length > 0 && ` · ${operatorNames(net, line.operators, words)}`}
              </p>
            )}
          </>
        ),
      };
    });
    /* Services that have ended are still there for the full day. */
    const running = services.filter(({ first }) => !upcoming || first < Infinity).sort((a, b) => a.first - b.first);
    return (
      <>
        {choices}
        {!running.length && <p className="note">{l.nothing}</p>}
        <ServiceRows key={side} services={running} />
      </>
    );
  }

  const few = upcoming && !goals;
  return (
    <>
      {goals && <h2>{l.direct}</h2>}
      {choices}
      {!rows.length && <p className="note">{wanted && !upcoming ? words.missing : l.nothing}</p>}
      <ul className="rows trains">
        {rows.slice(0, few ? fewNext : shown).map(({ call, later }) => {
          const { trip, key, day: began, pattern, book, index, arrives, departs } = call;
          const [from, to] = ends(call);
          const line = net.line(pattern.lines[0]);
          const numbers = trip[5]?.join('/');
          const kind = trip[6] && book.table.kinds?.[trip[6]];
          const about = [
            numbers ? `${titleOf(from, tag)} → ${titleOf(to, tag)}` : titleOf(line, tag),
            textIn(kind || undefined, tag),
            goals && l.minutes(Math.round((timeAt(call, later) - callTime(call)) / 60)),
            side === 'all' && arrives !== undefined && departs !== undefined && `${l.arrivals} ${clock(arrives)}`,
          ].filter(Boolean);
          return (
            <Item key={[key, began, index, trip[4]].join(' ')}>
              <Go go={go} to={tripLink(route, stop!.id, call)}>
                <time>
                  {clock(arriving ? arrives! : callTime(call))}
                  {goals && ` → ${clock(timeAt(call, later))}`}
                </time>
                <b>
                  {numbers ?? endOf(call)}
                  {about.length > 0 && <em>{about.join(' · ')}</em>}
                </b>
                {line && <LineMark line={line} />}
              </Go>
            </Item>
          );
        })}
      </ul>
      {!few && more}
    </>
  );
}
