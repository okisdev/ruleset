import { textIn, titleOf } from 'atlas-pipeline/languages';
import { modes, type Line, type NamedOperator, type Place } from 'atlas-pipeline/transport/model';
import { useMemo, useState } from 'react';
import { readIndex } from '../../transport/data.ts';
import { branchesOf } from '../../transport/draw.ts';
import { useAsked } from '../address.tsx';
import { useWords } from '../language.ts';
import { Go } from '../panel.tsx';
import { within } from '../route.ts';
import { useMore } from '../stores.tsx';
import { Demand } from './demand.tsx';
import {
  Item,
  lineLit,
  LineRow,
  lineRoute,
  localOf,
  operatorNames,
  placeLit,
  PlaceRow,
  placeRoute,
  type Props,
} from './parts.tsx';
import { Status } from './status.tsx';
import { mostPicks } from './view.ts';

const sequence = new Intl.Collator('en', { numeric: true });
const inOrder = (a: Line, b: Line) =>
  modes.indexOf(a.mode) - modes.indexOf(b.mode) ||
  Number(!a.sign) - Number(!b.sign) ||
  sequence.compare(a.sign ?? '', b.sign ?? '') ||
  sequence.compare(titleOf(a, 'en'), titleOf(b, 'en'));

function Lines({ lines, ...props }: Props & { lines: Line[] }) {
  const { transport: l, tag } = useWords();
  const { view, route, go } = props;
  const { net, picks } = view;
  const { shown, more } = useMore(lines.length);
  const ids = picks.map(({ id }) => id);
  const toggle = (id: string) => {
    const next = ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];
    go({ ...route, lines: next.join(',') || undefined });
  };
  if (!lines.length) return null;
  return (
    <>
      <ul className="rows">
        {lines.slice(0, shown).map((line) => {
          const picked = ids.includes(line.id);
          const length = line.places?.length ?? branchesOf(net, line.id)[0]?.calls.length ?? 0;
          return (
            <Item key={line.id} className="option" lit={lineLit(line.id)}>
              <LineRow net={net} line={line} to={lineRoute(route, line.id)} go={go}>
                {length ? l.stops(length) : undefined}
              </LineRow>
              {line.role !== 'corridor' && (
                <button
                  type="button"
                  title={l.compare(line.sign ?? titleOf(line, tag))}
                  aria-label={l.compare(line.sign ?? titleOf(line, tag))}
                  aria-pressed={picked}
                  disabled={ids.length >= mostPicks && !picked}
                  onClick={() => toggle(line.id)}
                >
                  {picked ? '✓' : '+'}
                </button>
              )}
            </Item>
          );
        })}
      </ul>
      {more}
    </>
  );
}

function Places({ places, riding, ...props }: Props & { places: Place[]; riding?: boolean }) {
  const words = useWords();
  const { transport: l } = words;
  const { view, route, go } = props;
  const { net } = view;
  const { shown, more } = useMore(places.length);
  return (
    <>
      <ul className="rows">
        {places.slice(0, shown).map((place) => {
          const operators = operatorNames(net, place.operators, words);
          const parts = net.parts(place.id).length;
          return (
            <Item key={place.id} lit={placeLit(place)}>
              <PlaceRow
                net={net}
                place={place}
                to={placeRoute(route, place.id)}
                go={go}
                detail={[localOf(place, words), operators].filter(Boolean).join(' · ') || undefined}
              >
                {riding && place.riders
                  ? l.perDay(place.riders.daily, place.riders.year)
                  : place.kind === 'complex' && parts
                    ? l.stationCount(parts)
                    : undefined}
              </PlaceRow>
            </Item>
          );
        })}
      </ul>
      {more}
    </>
  );
}

function Operators({ operators, view, route, go }: Props & { operators: NamedOperator[] }) {
  const { transport: l, tag } = useWords();
  const { net } = view;
  const counts = useMemo(() => {
    const found = new Map<string, number>();
    for (const { role, operators: ids } of net.lines)
      if (role === 'service') for (const id of ids) found.set(id, (found.get(id) ?? 0) + 1);
    return found;
  }, [net]);
  const { shown, more } = useMore(operators.length);
  return (
    <>
      <ul className="rows">
        {operators.slice(0, shown).map((operator) => (
          <li key={operator.id}>
            <Go go={go} to={within(route, { operator: operator.id })}>
              <b>{titleOf(operator, tag)}</b>
              {counts.get(operator.id) && <small>{l.lineCount(counts.get(operator.id)!)}</small>}
            </Go>
          </li>
        ))}
      </ul>
      {more}
    </>
  );
}

/** The whole network in the view that is open: its lines, or what else its data can tell. */
export function Home(props: Props & { open: string }) {
  const words = useWords();
  const { transport: l, tag } = words;
  const { view, route, go, open } = props;
  const { net, picks } = view;
  const [region, choose] = useState('');

  const index = useAsked('index', readIndex);
  const regions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { subdivision, kind } of net.places)
      if (subdivision && kind !== 'complex') counts.set(subdivision, (counts.get(subdivision) ?? 0) + 1);
    return [...counts].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }));
  }, [net]);
  const inside = useMemo(
    () => new Set(net.places.filter(({ subdivision }) => subdivision === region).map(({ id }) => id)),
    [net, region],
  );
  const inRegion = (ids: string[]) => !region || ids.some((id) => inside.has(id));
  const calls = (line: Line) => line.places ?? net.patternsOf(line.id).flatMap((pattern) => pattern.calls);

  const services = useMemo(() => {
    const role = net.entry.counts.services ? 'service' : 'infrastructure';
    const own = net.lines.filter((line) => line.role === role);
    /* Nobody knows a line of track by its number, so the ones with the most stations come first. */
    return role === 'service'
      ? own.sort(inOrder)
      : own.sort((a, b) => (b.places?.length ?? 0) - (a.places?.length ?? 0) || inOrder(a, b));
  }, [net]);

  function list() {
    switch (open) {
      case 'demand':
        return <Demand {...props} />;
      case 'status':
        return <Status view={view} />;
      case 'operators': {
        const names = new Intl.Collator(words.tag);
        return (
          <Operators
            {...props}
            operators={[...net.operators.values()]
              .filter(({ subdivisions }) => !region || subdivisions?.includes(region))
              .sort((a, b) => names.compare(titleOf(a, tag), titleOf(b, tag)))}
          />
        );
      }
      case 'hubs':
        return (
          <Places
            {...props}
            riding
            places={net.places
              .filter(({ id, kind, parent }) => kind === 'complex' && !parent && inRegion([id]))
              .sort(
                (a, b) =>
                  (b.riders?.daily ?? 0) - (a.riders?.daily ?? 0) || net.parts(b.id).length - net.parts(a.id).length,
              )}
          />
        );
      case 'riders':
        return (
          <>
            <p className="note">{l.ridersNote}</p>
            <Places
              {...props}
              riding
              places={net.places
                .filter(({ id, riders, parent }) => riders && !net.place(parent)?.riders && inRegion([id]))
                .sort((a, b) => b.riders!.daily - a.riders!.daily)}
            />
          </>
        );
      case 'corridors':
        return (
          <>
            <p className="note">{l.corridorNote}</p>
            <Lines {...props} lines={net.lines.filter(({ role }) => role === 'corridor')} />
          </>
        );
      default: {
        const shown = services.filter((line) => (open === 'all' || line.mode === open) && inRegion(calls(line)));
        return (
          <>
            <Lines {...props} lines={shown} />
            {region && open === 'all' && (
              <section>
                <h2>{l.stations}</h2>
                <Places {...props} places={net.places.filter(({ id, kind }) => kind !== 'complex' && inRegion([id]))} />
              </section>
            )}
          </>
        );
      }
    }
  }

  const regional = regions.length > 1 && !['demand', 'corridors', 'status'].includes(open);
  return (
    <>
      {(regional || picks.length > 0) && (
        <nav className="tools">
          {regional && (
            <select aria-label={l.region} value={region} onChange={(event) => choose(event.target.value)}>
              <option value="">{l.everywhere}</option>
              {regions.map(([id, count]) => (
                <option key={id} value={id}>
                  {textIn(index.value?.subdivisions[id], tag) ?? id.toUpperCase()} ({count})
                </option>
              ))}
            </select>
          )}
          {picks.map((line) => (
            <button
              key={line.id}
              type="button"
              aria-label={l.remove(line.sign ?? titleOf(line, tag))}
              onClick={() => {
                const rest = picks.filter(({ id }) => id !== line.id).map(({ id }) => id);
                go({ ...route, lines: rest.join(',') || undefined });
              }}
            >
              {line.sign ?? titleOf(line, tag)} ×
            </button>
          ))}
          {picks.length > 0 && (
            <button type="button" onClick={() => go({ ...route, lines: undefined })}>
              {l.clear}
            </button>
          )}
        </nav>
      )}
      {list()}
    </>
  );
}
