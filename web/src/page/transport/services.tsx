import { titleOf } from 'atlas-pipeline/languages';
import type { Line, Pattern } from 'atlas-pipeline/transport/model';
import { hoursFrom } from 'atlas-pipeline/transport/timetable';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { booksAt, frequenciesOn } from '../../transport/data.ts';
import { Waiting } from '../address.tsx';
import { useWords } from '../language.ts';
import { keep, type Lit } from '../lit.ts';
import { None } from '../none.tsx';
import { useLoaded } from './hooks.ts';
import { clock, type Coming, headed, Item, lineLit, LineRow, lineRoute, type Props, Times } from './parts.tsx';
import type { OpenView } from './view.ts';

/** A line that comes in one direction, with its next times. */
export interface Service {
  key: string;
  lit?: Lit;
  mark: ReactNode;
  goal?: string;
  about?: string;
  times: Coming[];
  detail: () => ReactNode;
}
/** One row for each line and direction. A click opens what else is known about it and keeps the line on the map. */
export function ServiceRows({ services }: { services: Service[] }) {
  const [open, show] = useState<string>();
  useEffect(() => () => keep(undefined), []);
  return (
    <ul className="rows services">
      {services.map(({ key, lit, mark, goal, about, times, detail }) => (
        <Item key={key} lit={lit} data-open={open === key || undefined}>
          <button
            type="button"
            data-item
            aria-expanded={open === key}
            onClick={() => {
              const same = open === key;
              show(same ? undefined : key);
              keep(same ? undefined : lit);
            }}
          >
            {mark}
            <b>
              {goal}
              {about && <em>{about}</em>}
            </b>
            <Times times={times} />
          </button>
          {open === key && <div className="detail">{detail()}</div>}
        </Item>
      ))}
    </ul>
  );
}

/** The first and the last departure of every line here, by the line and the stop that comes next. */
function useHours({ net, places, day }: OpenView) {
  const timed = net.entry.timetables.some(({ only }) => !only || places.some((place) => only.includes(place)));
  return useLoaded(timed ? ['hours', net.entry.id, places.join(), day].join(' ') : undefined, async () => {
    const [own, posted] = await Promise.all([booksAt(net, places, day), frequenciesOn(net, day)]);
    return hoursFrom([...new Set([...own, ...posted])], new Set(places), day);
  });
}
type Hours = Awaited<ReturnType<typeof hoursFrom>>;
function hoursOf(known: Hours | undefined, line: string, next: string | undefined) {
  const all = [...(known ?? [])].filter(([key]) =>
    next === undefined ? key.startsWith(`${line} `) : key === `${line} ${next}`,
  );
  if (!all.length) return;
  return [Math.min(...all.map(([, { first }]) => first)), Math.max(...all.map(([, { last }]) => last))] as const;
}

/** The first and the last departure of one line, under its next ones. */
export function HoursNote({ view, line, next }: { view: OpenView; line: string; next?: string }) {
  const { transport: l } = useWords();
  const hours = hoursOf(useHours(view).value, line, next);
  return hours ? (
    <p>
      {l.firstLast} · {l.range(clock(hours[0]), clock(hours[1]))}
    </p>
  ) : null;
}

/** The lines that leave here, one row for each way they go, with their first and last departure. */
export function Lines({ view, route, go }: Props) {
  const { transport: l, tag } = useWords();
  const { net, places } = view;
  const asked = useHours(view);
  const rows = useMemo(() => {
    const found = new Map<string, { line: Line; pattern: Pattern; next?: string }>();
    for (const { pattern, index } of net.callsAt(places)) {
      const next = pattern.calls[index + 1];
      if (next === undefined && !pattern.both) continue;
      for (const id of pattern.lines) {
        const line = net.line(id);
        const key = pattern.both ? id : `${id} ${next}`;
        const known = found.get(key);
        if (line && (!known || known.pattern.calls.length < pattern.calls.length))
          found.set(key, { line, pattern, next: pattern.both ? undefined : next });
      }
    }
    return [...found.values()].sort((a, b) =>
      (a.line.sign ?? titleOf(a.line, 'en')).localeCompare(b.line.sign ?? titleOf(b.line, 'en'), 'en', {
        numeric: true,
      }),
    );
  }, [net, places]);
  if (!rows.length) return <None>{l.nothing}</None>;
  return (
    <>
      {asked.failed && <Waiting {...asked} />}
      {!!asked.value?.size && <h2>{l.firstLast}</h2>}
      <ul className="rows">
        {rows.map(({ line, pattern, next }) => {
          const hours = hoursOf(asked.value, line.id, next);
          return (
            <Item key={`${line.id} ${next}`} lit={lineLit(line.id, pattern.both ? undefined : pattern.id)}>
              <LineRow
                net={net}
                line={line}
                to={lineRoute(route, line.id, pattern.both ? undefined : pattern.id)}
                go={go}
                {...(next === undefined
                  ? {}
                  : { title: headed(net, pattern, tag), detail: `${l.nextStop} ${titleOf(net.place(next), tag)}` })}
              >
                {hours && hours.map((time) => clock(time)).join(' · ')}
              </LineRow>
            </Item>
          );
        })}
      </ul>
    </>
  );
}
