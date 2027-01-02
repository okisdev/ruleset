import { ChevronLeftIcon, ChevronRightIcon } from '@mokiea/react/icon';
import { serviceDay } from 'atlas-pipeline/service-day';
import type { Spot } from 'atlas-pipeline/transport/model';
import { Waiting } from '../address.tsx';
import { useWords } from '../language.ts';
import { None } from '../none.tsx';
import { Head } from '../panel.tsx';
import { type Route, within } from '../route.ts';
import { Home } from './home.tsx';
import { JourneyPage } from './journey.tsx';
import { LinePage } from './line.tsx';
import { clock, LineMark, lineTitle, localOf, operatorNames, type Props } from './parts.tsx';
import { OperatorPage } from './operator.tsx';
import { PlacePage } from './place.tsx';
import { type PlayerProps, TrafficPlayer } from './player.tsx';
import { TripPage } from './trip.tsx';
import { coverage, type TransportView } from './view.ts';

/** The service day and the time that the page is about. Without them it follows the clock. */
function When({ view, route, go }: Props) {
  const { transport: l } = useWords();
  const { net, day, at, today, time } = view;
  const range = coverage(net.entry);
  const to = (part: Route) => go({ ...route, run: undefined, ...part });
  if (!range) return null;
  return (
    <div className="rail-date transit-date">
      <button
        type="button"
        aria-label={l.previous}
        disabled={day <= range.from}
        onClick={() => to({ day: serviceDay(day, -1) })}
      >
        <ChevronLeftIcon size={16} />
      </button>
      <input
        type="date"
        aria-label={l.date}
        value={day}
        min={range.from}
        max={range.to}
        onChange={(event) => event.target.value && to({ day: event.target.value })}
      />
      <input
        type="time"
        aria-label={l.time}
        value={clock(time).slice(0, 5)}
        onChange={(event) => to({ at: event.target.value || undefined })}
      />
      <button type="button" aria-pressed={today} onClick={() => to({ day: undefined, at: undefined })}>
        {l.now}
      </button>
      <button
        type="button"
        aria-label={l.next}
        disabled={day >= range.to}
        onClick={() => to({ day: serviceDay(day, 1) })}
      >
        <ChevronRightIcon size={16} />
      </button>
      {at === undefined && !today && <span className="rail-note">{l.wholeDay}</span>}
    </div>
  );
}

/** Where the data is from, and from which days its timetables are. */
function Credit({ view }: Pick<Props, 'view'>) {
  const { transport: l } = useWords();
  const { entry } = view.net;
  const { sources } = entry;
  const range = coverage({ ...entry, timetables: entry.timetables.filter(({ trips }) => trips) });
  return (
    <small className="credit">
      {range && `${l.timetable} ${l.range(range.from, range.to)} · `}
      {sources.map(({ id, name, url }, i) => (
        <span key={id}>
          {i > 0 && ' · '}
          <a href={url} target="_blank" rel="noopener">
            {name}
          </a>
        </span>
      ))}
      {' · '}
      <a href="/latest/NOTICE.txt" target="_blank" rel="noopener">
        {l.terms}
      </a>
    </small>
  );
}

const SpotPage = ({ spot: { code, position } }: { spot: Spot }) => (
  <p className="rail-note">
    {code && `${code} · `}
    {position.toReversed().join(', ')}
  </p>
);

/** What the open route names, or nothing where the network does not know it. */
function useSubject(props: Props) {
  const words = useWords();
  const { transport: l, field } = words;
  const { view, route } = props;
  const { net, home, stop, to, line, pattern, operator, spot, spots, trips, found } = view;
  const network = within(route);
  if (route.trip) {
    const ends =
      found && [found.pattern.calls[0], found.pattern.calls.at(-1)!].map((id) => net.place(id)?.[field] ?? id);
    const own = found && net.line(found.pattern.lines[0]);
    const [, , , , , numbers, kind] = found?.trip ?? [];
    const named = kind && found?.book.table.kinds?.[kind]?.[field];
    return {
      title: numbers?.join(' / ') ?? (own ? [own.sign ?? own[field], named].filter(Boolean).join(' · ') : route.trip),
      note: ends ? ends.join(' → ') : trips.value ? undefined : net.entry[field],
      mark: own && <LineMark line={own} />,
      back: stop ? within(route, { stop: stop.id }) : network,
      known: true,
    };
  }
  if (stop && to)
    return {
      title: `${stop[field]} → ${to[field]}`,
      note: net.entry[field],
      back: within(route, { stop: stop.id }),
      known: true,
    };
  if (route.stop || route.to)
    return {
      title: stop?.[field] ?? route.stop ?? '',
      note:
        stop && [localOf(stop, words), ...net.signs(stop), stop.road, l.places[stop.kind]].filter(Boolean).join(' · '),
      back: network,
      known: !!stop && !route.to,
    };
  if (route.line || route.pattern)
    return {
      title: line ? lineTitle(net, line, words) : (route.line ?? route.pattern!),
      note:
        line &&
        [localOf(line, words), l.modes[line.mode], operatorNames(net, line.operators, words)]
          .filter(Boolean)
          .join(' · '),
      mark: line?.sign && <LineMark line={line} />,
      back: network,
      known: !!line && (!route.pattern || !!pattern),
    };
  if (route.operator)
    return {
      title: operator?.[field] ?? route.operator,
      note: operator && (localOf(operator, words) ?? l.operator),
      back: { ...network, layer: 'operators' },
      known: !!operator,
    };
  if (route.spot)
    return {
      title: spot?.[field] ?? route.spot,
      note: spot && l.spots[spot.kind],
      back: network,
      known: !!spot || !spots.value,
    };
  return {
    title: net.entry[field],
    note: l.count(net.entry.counts.places, net.lines.filter(({ role }) => role !== 'corridor').length),
    back: route.layer || route.lines ? network : { place: net.entry.regions[0] },
    known: home,
  };
}

function Opened(props: Props & PlayerProps) {
  const { transport: l } = useWords();
  const { view, route, go } = props;
  const { stop, to, line, operator, spot, home } = view;
  const { title, note, mark, back, known } = useSubject(props);
  const dated = known && !route.spot && !route.operator;
  const page = () => {
    if (!known) return <None>{l.missing}</None>;
    if (route.trip) return <TripPage {...props} />;
    if (stop && to) return <JourneyPage {...props} from={stop} to={to} />;
    if (stop) return <PlacePage {...props} stop={stop} />;
    if (line) return <LinePage key={line.id} {...props} line={line} />;
    if (operator) return <OperatorPage key={operator.id} {...props} operator={operator} />;
    if (route.spot) return spot ? <SpotPage spot={spot} /> : <Waiting {...view.spots} />;
    return (
      <>
        {home && view.net.has('motion') && <TrafficPlayer {...props} />}
        <Home {...props} />
      </>
    );
  };
  return (
    <>
      <Head title={title} note={note} mark={mark} back={back} go={go} />
      {dated && <When {...props} />}
      {page()}
      <Credit view={view} />
    </>
  );
}

/** The panel of a network, which shows what its data can tell and nothing else. */
export function TransportPanel({ view, ...props }: Omit<Props, 'view'> & PlayerProps & { view: TransportView }) {
  const words = useWords();
  const { route, go, directory } = props;
  const { net, opened } = view;
  const known = directory.transport.find(({ id }) => id === route.network);
  if (net) return <Opened {...props} view={{ ...view, net }} />;
  return (
    <>
      <Head title={known?.[words.field] ?? words.transport.network} go={go} back={{}} />
      {known ? <Waiting {...opened} /> : <None>{words.missing}</None>}
    </>
  );
}
