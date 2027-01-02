import { serviceClock } from 'atlas-pipeline/service-day';
import type { Line, Pattern, Place, Titles } from 'atlas-pipeline/transport/model';
import type { Net } from 'atlas-pipeline/transport/net';
import { type CSSProperties, Fragment, type ReactNode, useEffect, useRef } from 'react';
import { branchesOf } from '../../transport/draw.ts';
import { useWords } from '../language.ts';
import { light, type Lit, litNow, useIsLit } from '../lit.ts';
import { Go, type Shared } from '../panel.tsx';
import { type Route, within } from '../route.ts';
import type { Words } from '../words/en.ts';
import type { OpenView } from './view.ts';

export type Props = Shared & { view: OpenView };

/** Seconds of a service day as its clock shows them. */
export const clock = (seconds: number) => serviceClock(Math.floor(seconds / 60));
/** The same without the days that have passed, where the calls around it tell them. */
export const hourOf = (seconds: number) => clock(seconds).slice(0, 5);

/** Minor units as money, with the symbol that the country of the currency uses. */
export function money(minor: number, currency: string, { tag }: Words) {
  const format = new Intl.NumberFormat(tag, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' });
  return format.format(minor / 10 ** format.resolvedOptions().maximumFractionDigits!);
}

/** What the signs say on the spot, unless it is what the page says already. */
export function localOf({ name, zh, zhHant, local }: Titles, { field }: Words) {
  const own = { name, zh, zhHant }[field];
  return local && local !== own ? local : undefined;
}

/** What a source wrote, in the language of the page if it has that. */
export const said = (text: Partial<Titles> | undefined, { field }: Words) =>
  text && (text[field] ?? text.local ?? text.zhHant ?? text.name);

const channel = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
/** White as on most signs, unless the color is too light for it. */
function inkOn(color: string) {
  const [red, green, blue] = [1, 3, 5].map((at) => channel(parseInt(color.slice(at, at + 2), 16) / 255));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.28 ? '#111' : '#fff';
}
export function Badge({ color, children }: { color?: string; children: ReactNode }) {
  return (
    <span className="badge" style={color ? { backgroundColor: color, color: inkOn(color) } : undefined}>
      {children}
    </span>
  );
}
/** The sign of a line, or a stroke in its color where it has none. */
export function LineMark({ line: { sign, color, mode } }: { line: Line }) {
  if (sign) return <Badge color={color}>{sign}</Badge>;
  return (
    <i>
      <span className={`stroke ${mode}`} style={color ? { background: color } : undefined} />
    </i>
  );
}

/** What a line is called next to its sign. A number says where it goes instead of repeating itself. */
export function lineTitle(net: Net, line: Line, { field }: Words) {
  const [longest] = line.sign && line.name.endsWith(line.sign) ? branchesOf(net, line.id) : [];
  const ends = longest && [longest.calls[0], longest.calls.at(-1)!].map((id) => net.place(id)?.[field] ?? id);
  return ends ? [...new Set(ends)].join(' ↔ ') : line[field];
}
/** Where a service goes, in the words of its signs or as the name of its last stop. */
export const headed = (net: Net, { towards, bound, calls }: Pattern, field: Words['field']) =>
  towards ?? net.place(bound ?? calls.at(-1))?.[field];
export const operatorNames = (net: Net, ids: string[] = [], { field }: Words) =>
  ids.flatMap((id) => net.operators.get(id)?.[field] ?? []).join(' · ');

export const lineLit = (id: string, pattern?: string): Lit => ({ key: `line ${id}`, pattern });
export const placeLit = ({ id, position }: Place): Lit => ({ key: `place ${id}`, at: position });

/** A row that the map shows while the reader points at it, and that shows itself when the reader points at the map. */
export function Item({
  lit,
  children,
  ...rest
}: {
  lit?: Lit;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  'data-open'?: boolean;
  'data-stage'?: string;
}) {
  const row = useRef<HTMLLIElement>(null);
  const on = useIsLit(lit);
  useEffect(() => {
    if (on && litNow()?.map) row.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [on]);
  return (
    <li
      {...rest}
      ref={row}
      data-lit={on || undefined}
      onPointerEnter={(event) => event.pointerType !== 'touch' && light(lit)}
      onPointerLeave={() => light(undefined)}
      onFocus={() => light(lit)}
      onBlur={() => light(undefined)}
    >
      {children}
    </li>
  );
}

export function LineRow({
  net,
  line,
  to,
  go,
  title,
  detail,
  children,
}: {
  net: Net;
  line: Line;
  to: Route;
  go: Shared['go'];
  title?: string;
  detail?: ReactNode;
  children?: ReactNode;
}) {
  const words = useWords();
  const more = detail ?? localOf(line, words);
  return (
    <Go go={go} to={to}>
      <LineMark line={line} />
      <b>
        {title ?? lineTitle(net, line, words)}
        {more && <em>{more}</em>}
      </b>
      {children && <small>{children}</small>}
    </Go>
  );
}

/** A place with its code, what tells it from another one of its name, and what the list is about. */
export function PlaceRow({
  net,
  place,
  to,
  go,
  detail,
  children,
}: {
  net: Net;
  place: Place;
  to: Route;
  go: Shared['go'];
  detail?: ReactNode;
  children?: ReactNode;
}) {
  const words = useWords();
  const more = detail ?? localOf(place, words) ?? place.road;
  const [code] = net.signs(place);
  return (
    <Go go={go} to={to}>
      <b>
        {place[words.field]}
        {more && <em>{more}</em>}
      </b>
      {(children || code) && <small>{children ?? code}</small>}
    </Go>
  );
}

export const placeRoute = (route: Route, stop: string, part: Route = {}) => within(route, { stop, ...part });
export const lineRoute = (route: Route, line: string, pattern?: string) => within(route, { line, pattern });

/** One call of a line or a trip on its diagram. */
export interface Step {
  place?: Place;
  id: string;
  /** What stands below the name: a code, and the times there. */
  under?: ReactNode;
  /** Nobody knows the track from here to the next one. */
  gap?: boolean;
  /** A train that stands here, or is on the way to the next one. */
  train?: { number: string; moving: boolean };
}
/** The stops of a line in their order: side by side along the line where there is room, and one below the other on a phone. */
export function Diagram({ steps, color, route, go }: { steps: Step[]; color?: string } & Pick<Props, 'route' | 'go'>) {
  const { field } = useWords();
  return (
    <ol className="diagram" style={color ? ({ '--line': color } as CSSProperties) : undefined}>
      {steps.map(({ place, id, under, gap, train }, i) => (
        <Item
          key={`${id} ${i}`}
          lit={place && placeLit(place)}
          data-stage={gap ? 'gap' : undefined}
          className={place?.status}
        >
          <Go go={go} to={placeRoute(route, id)}>
            <b>{place?.[field] ?? id}</b>
            <i aria-hidden>
              {train && (
                <span className="here" data-moving={train.moving || undefined}>
                  {train.number}
                </span>
              )}
            </i>
            <small>{under}</small>
          </Go>
        </Item>
      ))}
    </ol>
  );
}

/** When the next ones come: the first stands out, and a time by timetable or a full vehicle looks different. */
export interface Coming {
  /** Minutes from now, or what to say instead. */
  minutes?: number;
  text?: string;
  planned?: boolean;
  full?: boolean;
  /** Not a time to hurry for, such as the hours of a whole day. */
  quiet?: boolean;
  /** All of it in words. */
  label: string;
}
export function Times({ times }: { times: Coming[] }) {
  const { transport: l } = useWords();
  /* The unit belongs to the minutes, and a time of day after them has none. */
  const last = times.findLastIndex(({ minutes, text }) => minutes && !text);
  return (
    <span className="times" role="img" aria-label={times.map(({ label }) => label).join(', ')}>
      {times.map(({ minutes, text, planned, full, quiet }, i) => {
        const Part = i || quiet ? 'span' : 'strong';
        return (
          <Fragment key={i}>
            <Part data-planned={planned || undefined} data-full={full || undefined}>
              {text ?? (minutes || l.due)}
            </Part>
            {i === last && <span>{l.minute}</span>}
          </Fragment>
        );
      })}
    </span>
  );
}

/** A part of the page that stays closed until somebody asks for it. */
export function More({
  title,
  open,
  onOpen,
  children,
}: {
  title: ReactNode;
  open?: boolean;
  onOpen?: () => void;
  children: ReactNode;
}) {
  return (
    <details className="more" open={open} onToggle={(event) => event.currentTarget.open && onOpen?.()}>
      <summary>{title}</summary>
      {children}
    </details>
  );
}
