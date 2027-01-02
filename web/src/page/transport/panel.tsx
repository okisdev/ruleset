import { textIn, titleOf } from 'atlas-pipeline/languages';
import { Button, IconButton } from '@mokiea/react/button';
import { ChevronLeftIcon, ChevronRightIcon, PlayIcon } from '@mokiea/react/icon';
import { Popover } from '@mokiea/react/popover';
import { serviceDay } from 'atlas-pipeline/service-day';
import type { Spot } from 'atlas-pipeline/transport/model';
import { useState } from 'react';
import { Waiting } from '../address.tsx';
import { useWords } from '../language.ts';
import { None } from '../none.tsx';
import { Head } from '../panel.tsx';
import { type Route, within } from '../route.ts';
import { openView } from '../views.ts';
import { Home } from './home.tsx';
import { JourneyPage, Swap } from './journey.tsx';
import { LinePage } from './line.tsx';
import { clock, LineMark, lineTitle, localOf, operatorNames, type Props } from './parts.tsx';
import { OperatorPage } from './operator.tsx';
import { PlacePage } from './place.tsx';
import { Player, type PlayerProps } from './player.tsx';
import { TripPage } from './trip.tsx';
import { coverage, minutesTo, type TransportView } from './view.ts';
import { viewsOf } from './views.ts';

/** The service day and the time that the page and the map are about. Without them both follow the clock. */
function When({ view, route, go }: Props) {
  const { transport: l, tag } = useWords();
  const { net, day, at, today, time } = view;
  const range = coverage(net.entry)!;
  const to = (part: Route) => go({ ...route, run: undefined, ...part });
  const date = new Intl.DateTimeFormat(tag, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(day));
  return (
    <Popover
      label={`${l.date} · ${l.time}`}
      placement="top-end"
      width={280}
      trigger={({ open, toggle }) => (
        <Button size="sm" aria-haspopup="dialog" aria-expanded={open} onClick={toggle}>
          {today ? l.now : date} {(today || at !== undefined) && clock(time).slice(0, 5)}
        </Button>
      )}
    >
      <div className="when">
        <div>
          <IconButton
            label={l.previous}
            size="sm"
            icon={<ChevronLeftIcon />}
            disabled={day <= range.from}
            onClick={() => to({ day: serviceDay(day, -1) })}
          />
          <input
            type="date"
            aria-label={l.date}
            value={day}
            min={range.from}
            max={range.to}
            onChange={(event) => event.target.value && to({ day: event.target.value })}
          />
          <IconButton
            label={l.next}
            size="sm"
            icon={<ChevronRightIcon />}
            disabled={day >= range.to}
            onClick={() => to({ day: serviceDay(day, 1) })}
          />
        </div>
        <div>
          <input
            type="time"
            aria-label={l.time}
            value={today || at !== undefined ? clock(time).slice(0, 5) : ''}
            onChange={(event) => to({ at: event.target.value || undefined })}
          />
          <Button size="sm" disabled={today} onClick={() => to({ day: undefined, at: undefined })}>
            {l.now}
          </Button>
        </div>
        {at === undefined && !today && <p>{l.wholeDay}</p>}
      </div>
    </Popover>
  );
}

/** More sources than this stay closed until somebody asks for them. */
const fewSources = 5;
/** Where the data is from, and from which days its timetables are. */
function Credit({ view }: Pick<Props, 'view'>) {
  const { transport: l } = useWords();
  const { net, status } = view;
  const { entry } = net;
  const range = coverage({ ...entry, timetables: entry.timetables.filter(({ trips }) => trips) });
  const silent = entry.live.status && (!net.has('status') || status.failed);
  const sources = entry.sources.map(({ id, name, url }, i) => (
    <span key={id}>
      {i > 0 && ' · '}
      <a href={url} target="_blank" rel="noopener">
        {name}
      </a>
    </span>
  ));
  const terms = (
    <a href="/latest/NOTICE.txt" target="_blank" rel="noopener">
      {l.terms}
    </a>
  );
  const facts = [range && `${l.timetable} ${l.range(range.from, range.to)}`, silent && l.noStatus].filter(Boolean);
  const many = sources.length > fewSources;
  return (
    <>
      <small className="credit">
        {facts.map((fact) => `${fact} · `)}
        {!many && <>{sources} · </>}
        {terms}
      </small>
      {many && (
        <details className="credit">
          <summary>
            {l.sources} · {sources.length}
          </summary>
          {sources}
        </details>
      )}
    </>
  );
}

const SpotPage = ({ spot: { code, position } }: { spot: Spot }) => (
  <p className="note">
    {code && `${code} · `}
    {position.toReversed().join(', ')}
  </p>
);

/** What the open route names, or nothing where the network does not know it. */
function useSubject(props: Props) {
  const words = useWords();
  const { transport: l, tag } = words;
  const { view, route } = props;
  const { net, home, stop, to, line, pattern, operator, spot, spots, trips, found } = view;
  const network = within(route);
  if (route.trip) {
    const ends =
      found && [found.pattern.calls[0], found.pattern.calls.at(-1)!].map((id) => titleOf(net.place(id), tag) ?? id);
    const own = found && net.line(found.pattern.lines[0]);
    const [, , , , , numbers, kind] = found?.trip ?? [];
    const named = kind && textIn(found?.book.table.kinds?.[kind], tag);
    return {
      title:
        numbers?.join(' / ') ?? (own ? [own.sign ?? titleOf(own, tag), named].filter(Boolean).join(' · ') : route.trip),
      note: ends ? ends.join(' → ') : trips.value ? undefined : titleOf(net.entry, tag),
      mark: own && <LineMark line={own} />,
      back: stop ? within(route, { stop: stop.id }) : network,
      known: true,
    };
  }
  if (stop && to)
    return {
      title: `${titleOf(stop, tag)} → ${titleOf(to, tag)}`,
      note: titleOf(net.entry, tag),
      back: within(route, { stop: stop.id }),
      known: true,
    };
  if (route.stop || route.to)
    return {
      title: titleOf(stop, tag) ?? route.stop ?? '',
      note:
        stop &&
        [
          stop.status && l[stop.status],
          localOf(stop, words),
          ...net.signs(stop),
          stop.road,
          l.places[stop.kind],
          stop.occasional && l.occasional,
        ]
          .filter(Boolean)
          .join(' · '),
      back: network,
      known: !!stop && !route.to,
    };
  if (route.line || route.pattern)
    return {
      title: line ? lineTitle(net, line, words) : (route.line ?? route.pattern!),
      note:
        line &&
        [
          line.suspended && l.suspended,
          line.transitOnly && words.guide.transit,
          localOf(line, words),
          l.modes[line.mode],
          operatorNames(net, line.operators, words),
        ]
          .filter(Boolean)
          .join(' · '),
      mark: line?.sign && <LineMark line={line} />,
      back: network,
      known: !!line && (!route.pattern || !!pattern),
    };
  if (route.operator)
    return {
      title: titleOf(operator, tag) ?? route.operator,
      note: operator && (localOf(operator, words) ?? l.operator),
      back: { ...network, layer: 'operators' },
      known: !!operator,
    };
  if (route.spot)
    return {
      title: titleOf(spot, tag) ?? route.spot,
      note: spot && l.spots[spot.kind],
      back: network,
      known: !!spot || !spots.value,
    };
  return {
    title: titleOf(net.entry, tag),
    note: l.count(net.entry.counts.places, net.lines.filter(({ role }) => role !== 'corridor').length),
    back: route.layer || route.lines ? network : { place: net.entry.regions[0] },
    known: home,
  };
}

const mostBrief = 4;
/** The next few departures, for a panel that is folded. */
function useBrief({ view }: Props) {
  const { transport: l } = useWords();
  const coming = (view.board.value?.rows ?? [])
    .flatMap((row) => {
      const minutes = minutesTo(row, view.now);
      return minutes === undefined ? [] : [{ line: row.line, minutes }];
    })
    .sort((a, b) => a.minutes - b.minutes)
    .slice(0, mostBrief);
  return coming.map(({ line, minutes }) => `${line} ${minutes ? l.minutes(minutes) : l.due}`).join(' · ') || undefined;
}

export interface PanelProps extends PlayerProps {
  /** Asks in the field of the page where a trip from the open place goes. */
  onDepart: (stop: string) => void;
}

function Opened({ onDepart, ...props }: Props & PanelProps) {
  const words = useWords();
  const { transport: l } = words;
  const { view, route, go } = props;
  const { net, stop, to, line, operator, spot, home, found } = view;
  const { title, note, mark, back, known } = useSubject(props);
  const brief = useBrief(props);
  const views = known ? viewsOf(props, words) : [];
  const open = openView(views, route);
  const subject = [route.trip, stop?.id, home].join(' ');
  const [playing, play] = useState<string>();
  const plays = net.has('motion') && known && (route.trip ? !!found && !!view.sections?.size : home);
  const page = () => {
    if (!known) return <None>{l.missing}</None>;
    if (route.trip) return <TripPage {...props} open={open} />;
    if (stop && to) return <JourneyPage {...props} from={stop} to={to} />;
    if (stop) return <PlacePage {...props} stop={stop} open={open} />;
    if (line) return <LinePage key={line.id} {...props} line={line} open={open} />;
    if (operator) return <OperatorPage key={operator.id} {...props} operator={operator} open={open} />;
    if (route.spot) return spot ? <SpotPage spot={spot} /> : <Waiting {...view.spots} />;
    return <Home {...props} open={open} />;
  };
  return (
    <>
      <Head
        title={title}
        note={note}
        brief={brief}
        mark={mark}
        back={back}
        go={go}
        wide={!route.spot}
        views={views}
        view={open}
        actions={
          known && (
            <>
              {stop && !to && !route.trip && net.has('plan') && !stop.occasional && (
                <Button size="sm" onClick={() => onDepart(stop.id)}>
                  {l.fromHere}
                </Button>
              )}
              {stop && to && <Swap route={route} go={go} />}
              {plays && (
                <IconButton
                  label={route.trip ? l.replay : l.traffic}
                  size="sm"
                  icon={<PlayIcon />}
                  aria-pressed={playing === subject}
                  onClick={() => play(playing === subject ? undefined : subject)}
                />
              )}
              {coverage(net.entry) && !spot && !operator && <When {...props} />}
            </>
          )
        }
      />
      {plays && playing === subject && (
        <Player key={subject} {...props} found={route.trip ? found : undefined} onClose={() => play(undefined)} />
      )}
      {page()}
      <Credit view={view} />
    </>
  );
}

/** The panel of a network, which shows what its data can tell and nothing else. */
export function TransportPanel({ view, ...props }: Omit<Props, 'view'> & PanelProps & { view: TransportView }) {
  const words = useWords();
  const { route, go, directory } = props;
  const { net, opened } = view;
  const known = directory.transport.find(({ id }) => id === route.network);
  if (net) return <Opened {...props} view={{ ...view, net }} />;
  return (
    <>
      <Head title={titleOf(known, words.tag) ?? words.transport.network} go={go} back={{}} wide />
      {known ? <Waiting {...opened} /> : <None>{words.missing}</None>}
    </>
  );
}
