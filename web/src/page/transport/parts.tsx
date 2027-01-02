import { serviceClock } from 'atlas-pipeline/service-day';
import type { Line, Pattern, Place, Titles } from 'atlas-pipeline/transport/model';
import type { Net } from 'atlas-pipeline/transport/net';
import type { ReactNode } from 'react';
import { branchesOf } from '../../transport/draw.ts';
import { useWords } from '../language.ts';
import { Go, type Shared } from '../panel.tsx';
import { type Route, within } from '../route.ts';
import type { Words } from '../words/en.ts';
import type { OpenView } from './view.ts';

export type Props = Shared & { view: OpenView };

/** Seconds of a service day as its clock shows them. */
export const clock = (seconds: number) => serviceClock(Math.floor(seconds / 60));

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
    <span className="service-badge" style={color ? { backgroundColor: color, color: inkOn(color) } : undefined}>
      {children}
    </span>
  );
}
/** The sign of a line, or a stroke in its color where it has none. */
export function LineMark({ line: { sign, color, mode } }: { line: Line }) {
  if (sign) return <Badge color={color}>{sign}</Badge>;
  return (
    <i>
      <span className={`rail-key ${mode}`} style={color ? { background: color } : undefined} />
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
  mark,
  detail,
  children,
}: {
  net: Net;
  place: Place;
  to: Route;
  go: Shared['go'];
  mark?: ReactNode;
  detail?: ReactNode;
  children?: ReactNode;
}) {
  const words = useWords();
  const more = detail ?? localOf(place, words) ?? place.road;
  const [code] = net.signs(place);
  return (
    <Go go={go} to={to}>
      {mark}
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

/** Choices that change what the page shows, each of them an address. */
export function Choices({
  choices,
  go,
}: {
  choices: { key: string; label: string; to: Route; active: boolean }[];
  go: Shared['go'];
}) {
  return (
    <nav className="chips rail-filters">
      {choices.map(({ key, label, to, active }) => (
        <span key={key} data-active={active || undefined}>
          <Go go={go} to={to}>
            {label}
          </Go>
        </span>
      ))}
    </nav>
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
    <details className="transit-details" open={open} onToggle={(event) => event.currentTarget.open && onOpen?.()}>
      <summary>{title}</summary>
      {children}
    </details>
  );
}
