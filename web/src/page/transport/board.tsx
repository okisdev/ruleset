import { plain } from 'atlas-pipeline/names';
import type { LiveCall } from 'atlas-pipeline/transport/live';
import { type Call, callsAt, callTime, distinct, inForce } from 'atlas-pipeline/transport/timetable';
import { useMemo, useState } from 'react';
import { booksAt } from '../../transport/data.ts';
import { callOf, coded, lineCoded } from '../../transport/live.ts';
import { Waiting } from '../address.tsx';
import { useWords } from '../language.ts';
import { None } from '../none.tsx';
import { Go } from '../panel.tsx';
import { within } from '../route.ts';
import { useMore } from '../stores.tsx';
import { useLoaded } from './hooks.ts';
import { Badge, clock, LineMark, lineRoute, type Props, said, headed } from './parts.tsx';
import { coverage, isDirectOnly, type OpenView } from './view.ts';

const fewNext = 12;
const sides = ['departures', 'arrivals', 'all'] as const;

/** What a feed calls a board, by the line it is about or by what stops there. */
function useLabels({ net, keys }: OpenView) {
  const { field, transport: l } = useWords();
  return useMemo(() => {
    const named = keys.map((key) => lineCoded(net, 'boards', key.split('-')[0]));
    return new Map(
      keys.map((key, i) => {
        const place = coded(net, 'boards', key);
        const other = place && net.linesAt([place.id]).find((line) => !named.includes(line));
        return [key, named[i]?.[field] ?? (other && l.modes[other.mode]) ?? place?.[field] ?? key];
      }),
    );
  }, [net, keys, field, l]);
}

/** What comes next, as the operator announces it. */
export function LiveBoard({ view, route, go }: Props) {
  const words = useWords();
  const { transport: l, field, tag } = words;
  const { net, places, keys, key, pick, board, now } = view;
  const labels = useLabels(view);
  const [chosen, choose] = useState('');
  if (!keys.length || !view.today || view.counting) return null;
  const { value } = board;
  const time = new Intl.DateTimeFormat(tag, { timeStyle: 'short', hourCycle: 'h23', timeZone: net.entry.timezone });
  const goalOf = ({ to, towards }: LiveCall) => coded(net, 'boards', to)?.[field] ?? said(towards, words) ?? to ?? '';
  const goals = [...new Set(value?.rows.map(goalOf))];
  const goal = goals.includes(chosen) ? chosen : '';
  const rows = value?.rows.filter((row) => !goal || goalOf(row) === goal) ?? [];
  const times = rows.flatMap((row) => (row.time && !row.stopped ? [row.time] : [])).sort((a, b) => a - b);
  const gap = (goal || goals.length === 1) && times.length > 1 ? Math.round((times[1] - times[0]) / 60_000) : 0;
  const details = (row: LiveCall) => {
    const next = callOf(net, places, row);
    const after = next && net.place(next.pattern.calls[next.index + 1]);
    return [
      row.platform && l.platformAt(row.platform),
      row.via && l.via(coded(net, 'boards', row.via)?.[field] ?? row.via),
      row.arrives && l.arrivals,
      after && `${l.nextStop} ${after[field]}`,
      row.cars && l.cars(row.cars),
      row.special && (said(row.remark, words) ?? l.special),
      row.load && l.loads[row.load],
      row.vehicle && l.vehicles[row.vehicle],
      row.accessible && l.accessible,
      row.monitored === false && l.scheduled,
    ]
      .filter(Boolean)
      .join(' · ');
  };
  const when = ({ time: at, label, stopped }: LiveCall) => {
    if (stopped) return l.suspended;
    if (!at) return said(label, words);
    const minutes = Math.max(0, Math.ceil((at - now) / 60_000));
    return minutes > 60 ? time.format(at) : `${time.format(at)} · ${minutes ? l.minutes(minutes) : l.due}`;
  };
  return (
    <section>
      <h2>
        {l.liveBoard}
        {value && ` · ${time.format(value.updated)}`}
      </h2>
      {keys.length > 1 && (
        <nav className="rail-actions">
          {keys.map((name) => (
            <button key={name} type="button" aria-pressed={name === key} onClick={() => pick(name)}>
              {labels.get(name)}
            </button>
          ))}
        </nav>
      )}
      {board.failed ? (
        <div className="rail-actions">
          {l.noBoard}
          <button type="button" onClick={board.retry}>
            {words.retry}
          </button>
        </div>
      ) : !value ? (
        <Waiting {...board} />
      ) : (
        <>
          {value.delayed && <p className="rail-note">{l.boardDelay}</p>}
          {value.message && <p className="rail-note">{value.message}</p>}
          {!value.message && !value.rows.length && (
            <p className="rail-note">{value.unknown ? l.unknownBoard : l.noArrival}</p>
          )}
          {goals.length > 1 && (
            <div className="rail-date">
              <select aria-label={l.allDestinations} value={goal} onChange={(event) => choose(event.target.value)}>
                <option value="">{l.allDestinations}</option>
                {goals.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </div>
          )}
          {gap > 0 && <p className="rail-note">{l.gap(gap)}</p>}
          <ul className="rows connections">
            {rows.map((row, i) => {
              const line = lineCoded(net, 'boards', row.line);
              const more = details(row);
              const content = (
                <>
                  {line ? <LineMark line={line} /> : <Badge>{row.line}</Badge>}
                  <b>
                    {goalOf(row)}
                    {more && <em>{more}</em>}
                  </b>
                  <small>{when(row)}</small>
                </>
              );
              return (
                <li key={i}>
                  {line ? (
                    <Go go={go} to={lineRoute(route, line.id, callOf(net, places, row)?.pattern.id)}>
                      {content}
                    </Go>
                  ) : (
                    <div>{content}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

/** When it is at the later one of two calls of the same trip. */
function timeAt({ book, trip, index, departs, arrives }: Call, later: number) {
  const steps = book.table.profiles[trip[3]];
  const begins = (departs ?? arrives!) - steps[2 * index + (departs === undefined ? 0 : 1)];
  return begins + steps[2 * later];
}

/** The trips that call at the open place by timetable, or those of them that go on to another place. */
export function Timetable({ view, route, go }: Props) {
  const words = useWords();
  const { transport: l, field } = words;
  const { net, stop, places, day, today, at, time } = view;
  const goals = useMemo(() => view.to && isDirectOnly(net.entry) && new Set(net.members(view.to.id)), [net, view.to]);
  const [side, turn] = useState<(typeof sides)[number]>('departures');
  const [whole, show] = useState(false);
  const [text, type] = useState('');
  const covered = net.entry.timetables.some(({ only }) => !only || places.some((place) => only.includes(place)));
  const asked = useLoaded(covered && stop ? ['board', net.entry.id, stop.id, day].join(' ') : undefined, () =>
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
  const upcoming = (today || at !== undefined) && !whole;
  const wanted = plain(text.trim());
  const rows = calls.filter(({ call }) => {
    const { arrives, departs, trip, pattern } = call;
    if (upcoming && callTime(call) < time) return false;
    if (!goals && ((side === 'departures' && departs === undefined) || (side === 'arrivals' && arrives === undefined)))
      return false;
    if (!wanted || upcoming) return true;
    return (
      trip[5]?.some((number) => plain(number).startsWith(wanted)) ||
      pattern.calls.some((id) => {
        const place = net.place(id);
        return (
          place && [place.name, place.zh, place.zhHant, place.local ?? ''].some((name) => plain(name).includes(wanted))
        );
      })
    );
  });
  const { shown, more } = useMore(rows.length);
  if (!covered) return null;
  if (!asked.value) return <Waiting {...asked} />;
  const range = coverage(net.entry);
  if (!asked.value.some((book) => inForce(book, day)))
    return (
      <>
        <p className="rail-note">{l.wrongDate}</p>
        {range && (
          <nav className="chips">
            <Go go={go} to={{ ...route, day: range.to, at: undefined }}>
              {l.lastDate}
            </Go>
          </nav>
        )}
      </>
    );
  if (!calls.length) return goals ? <None>{l.noTrip}</None> : null;
  const few = upcoming && !goals;
  return (
    <section>
      <h2>{goals ? l.direct : l.departures}</h2>
      <nav className="rail-actions">
        {!goals &&
          sides.map((name) => (
            <button key={name} type="button" aria-pressed={side === name} onClick={() => turn(name)}>
              {l[name]}
            </button>
          ))}
        {(today || at !== undefined) && (
          <button type="button" aria-pressed={whole} onClick={() => show(!whole)}>
            {l.fullDay}
          </button>
        )}
      </nav>
      {!upcoming && calls.length > fewNext && (
        <input
          className="rail-input"
          type="search"
          aria-label={l.filter}
          placeholder={l.filter}
          value={text}
          onChange={(event) => type(event.target.value)}
        />
      )}
      {!rows.length && <p className="rail-note">{wanted && !upcoming ? words.missing : l.nothing}</p>}
      <ul className="rows rail-calls connections">
        {rows.slice(0, few ? fewNext : shown).map(({ call, later }) => {
          const { trip, key, day: began, pattern, book, index, arrives, departs } = call;
          const [from, to] = ends(call);
          const line = net.line(pattern.lines[0]);
          const numbers = trip[5]?.join('/');
          const kind = trip[6] && book.table.kinds?.[trip[6]];
          const leaves = side !== 'arrivals' || goals;
          const towards = side === 'arrivals' ? from?.[field] : headed(net, pattern, field);
          const about = [
            numbers ? `${from?.[field]} → ${to?.[field]}` : line?.[field],
            kind && kind[field],
            goals && l.minutes(Math.round((timeAt(call, later) - callTime(call)) / 60)),
            side === 'all' && arrives !== undefined && departs !== undefined && `${l.arrivals} ${clock(arrives)}`,
          ].filter(Boolean);
          return (
            <li key={[key, began, index, trip[4]].join(' ')}>
              <Go go={go} to={within(route, { trip: key, stop: stop!.id, day: began, at: undefined })}>
                <span>
                  {clock(leaves ? callTime(call) : arrives!)}
                  {goals && ` → ${clock(timeAt(call, later))}`}
                </span>
                <b>
                  {numbers ?? towards}
                  {about.length > 0 && <em>{about.join(' · ')}</em>}
                </b>
                {line && <LineMark line={line} />}
              </Go>
            </li>
          );
        })}
      </ul>
      {!few && more}
    </section>
  );
}
