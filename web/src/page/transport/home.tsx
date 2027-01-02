import { modes, type Line, type NamedOperator, type Place } from 'atlas-pipeline/transport/model';
import { useDeferredValue, useMemo, useState } from 'react';
import { readIndex } from '../../transport/data.ts';
import { branchesOf } from '../../transport/draw.ts';
import { findIn } from '../../transport/find.ts';
import { useAsked } from '../address.tsx';
import { useWords } from '../language.ts';
import { None } from '../none.tsx';
import { Go } from '../panel.tsx';
import { within } from '../route.ts';
import { useMore } from '../stores.tsx';
import { Demand } from './demand.tsx';
import { Choices, LineRow, lineRoute, localOf, operatorNames, PlaceRow, placeRoute, type Props } from './parts.tsx';
import { Status } from './status.tsx';
import { mostPicks } from './view.ts';

const mostFound = 40;
/** Fewer operators than this are named in the heading of each line anyway. */
const fewOperators = 8;

const sequence = new Intl.Collator('en', { numeric: true });
const inOrder = (a: Line, b: Line) =>
  modes.indexOf(a.mode) - modes.indexOf(b.mode) ||
  Number(!a.sign) - Number(!b.sign) ||
  sequence.compare(a.sign ?? '', b.sign ?? '') ||
  sequence.compare(a.name, b.name);

function Lines({ lines, ...props }: Props & { lines: Line[] }) {
  const { transport: l } = useWords();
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
      <ul className="rows connections">
        {lines.slice(0, shown).map((line) => {
          const picked = ids.includes(line.id);
          const length = line.places?.length ?? branchesOf(net, line.id)[0]?.calls.length ?? 0;
          return (
            <li key={line.id} className="rail-option">
              {line.role !== 'corridor' && (
                <button
                  type="button"
                  aria-label={l.compare(line.sign ?? line.name)}
                  aria-pressed={picked}
                  disabled={ids.length >= mostPicks && !picked}
                  onClick={() => toggle(line.id)}
                >
                  {picked ? '✓' : '+'}
                </button>
              )}
              <LineRow net={net} line={line} to={lineRoute(route, line.id)} go={go}>
                {length ? l.stops(length) : undefined}
              </LineRow>
            </li>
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
      <ul className="rows connections">
        {places.slice(0, shown).map((place) => {
          const operators = operatorNames(net, place.operators, words);
          const parts = net.parts(place.id).length;
          return (
            <li key={place.id}>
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
            </li>
          );
        })}
      </ul>
      {more}
    </>
  );
}

function Operators({ operators, view, route, go }: Props & { operators: NamedOperator[] }) {
  const { field, transport: l } = useWords();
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
              <b>{operator[field]}</b>
              {counts.get(operator.id) && <small>{l.lineCount(counts.get(operator.id)!)}</small>}
            </Go>
          </li>
        ))}
      </ul>
      {more}
    </>
  );
}

/** The whole network: what it has, chosen by what its data can tell. */
export function Home(props: Props) {
  const words = useWords();
  const { transport: l, field } = words;
  const { view, route, go } = props;
  const { net, picks } = view;
  const { layer } = route;
  const [text, type] = useState('');
  const [region, choose] = useState('');
  const wanted = useDeferredValue(text.trim());
  const found = useMemo(() => (wanted ? findIn(net, wanted, mostFound) : undefined), [net, wanted]);

  const index = useAsked('index', readIndex);
  const regions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { subdivision, kind } of net.places)
      if (subdivision && kind !== 'complex') counts.set(subdivision, (counts.get(subdivision) ?? 0) + 1);
    return [...counts].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }));
  }, [net]);

  const services = useMemo(() => net.lines.filter(({ role }) => role !== 'corridor').sort(inOrder), [net]);
  const corridors = useMemo(() => net.lines.filter(({ role }) => role === 'corridor'), [net]);
  const complexes = useMemo(
    () =>
      net.places
        .filter(({ kind, parent }) => kind === 'complex' && !parent)
        .sort(
          (a, b) => (b.riders?.daily ?? 0) - (a.riders?.daily ?? 0) || net.parts(b.id).length - net.parts(a.id).length,
        ),
    [net],
  );
  const inside = useMemo(
    () => new Set(net.places.filter(({ subdivision }) => subdivision === region).map(({ id }) => id)),
    [net, region],
  );
  const inRegion = (ids: string[]) => !region || ids.some((id) => inside.has(id));

  const tabs = [
    { key: '', label: l.all },
    ...(net.entry.modes.length > 1 ? net.entry.modes.map((mode) => ({ key: mode, label: l.modes[mode] })) : []),
    ...(net.operators.size > fewOperators ? [{ key: 'operators', label: l.operators }] : []),
    ...(complexes.length ? [{ key: 'hubs', label: l.hubs }] : []),
    ...(corridors.length ? [{ key: 'corridors', label: l.corridors }] : []),
    ...(net.has('demand') ? [{ key: 'demand', label: l.demand }] : []),
    ...(net.has('riders') ? [{ key: 'riders', label: l.riders }] : []),
  ];
  const tab = tabs.find(({ key }) => key === layer)?.key ?? '';

  function list() {
    if (found) {
      const { places, lines, operators } = found;
      if (!places.length && !lines.length && !operators.length) return <None>{words.missing}</None>;
      return (
        <>
          {operators.length > 0 && <Operators {...props} operators={operators} />}
          <Lines {...props} lines={lines} />
          {places.length > 0 && <Places {...props} places={places} />}
        </>
      );
    }
    if (tab === 'demand') return <Demand {...props} />;
    if (tab === 'operators') {
      const names = new Intl.Collator(words.tag);
      const shown = [...net.operators.values()]
        .filter(({ subdivisions }) => !region || subdivisions?.includes(region))
        .sort((a, b) => names.compare(a[field], b[field]));
      return <Operators {...props} operators={shown} />;
    }
    if (tab === 'hubs') return <Places {...props} places={complexes.filter((place) => inRegion([place.id]))} riding />;
    if (tab === 'riders') {
      const ranked = net.places
        .filter(({ id, riders, parent }) => riders && !net.place(parent)?.riders && inRegion([id]))
        .sort((a, b) => b.riders!.daily - a.riders!.daily);
      return (
        <>
          <p className="rail-note">{l.ridersNote}</p>
          <Places {...props} places={ranked} riding />
        </>
      );
    }
    if (tab === 'corridors')
      return (
        <>
          <p className="rail-note">{l.corridorNote}</p>
          <Lines {...props} lines={corridors} />
        </>
      );
    const role = net.entry.counts.services ? 'service' : 'infrastructure';
    const calls = (line: Line) => line.places ?? net.patternsOf(line.id).flatMap((pattern) => pattern.calls);
    const shown = services.filter((line) => line.role === role && (!tab || line.mode === tab) && inRegion(calls(line)));
    return (
      <>
        <Lines {...props} lines={shown} />
        {region && !tab && (
          <>
            <h2>{l.stations}</h2>
            <Places {...props} places={net.places.filter(({ id, kind }) => kind !== 'complex' && inRegion([id]))} />
          </>
        )}
      </>
    );
  }

  return (
    <>
      {tabs.length > 1 && (
        <Choices
          go={go}
          choices={tabs.map(({ key, label }) => ({
            key,
            label,
            active: key === tab,
            to: { ...within(route, { lines: route.lines }), layer: key || undefined },
          }))}
        />
      )}
      {picks.length > 0 && (
        <nav className="rail-actions rail-picked">
          <button type="button" onClick={() => go({ ...route, lines: undefined })}>
            {l.clear}
          </button>
          {picks.map((line) => (
            <button
              key={line.id}
              type="button"
              aria-label={l.remove(line.sign ?? line[field])}
              onClick={() => {
                const rest = picks.filter(({ id }) => id !== line.id).map(({ id }) => id);
                go({ ...route, lines: rest.join(',') || undefined });
              }}
            >
              {line.sign ?? line[field]} ×
            </button>
          ))}
        </nav>
      )}
      <Status view={view} />
      <input
        className="rail-input"
        type="search"
        aria-label={l.search}
        placeholder={l.search}
        value={text}
        onChange={(event) => type(event.target.value)}
      />
      {regions.length > 1 && !found && tab !== 'demand' && tab !== 'corridors' && (
        <div className="rail-date">
          <select aria-label={l.region} value={region} onChange={(event) => choose(event.target.value)}>
            <option value="">{l.everywhere}</option>
            {regions.map(([id, count]) => (
              <option key={id} value={id}>
                {index.value?.subdivisions[id]?.[field] ?? id.toUpperCase()} ({count})
              </option>
            ))}
          </select>
        </div>
      )}
      {list()}
    </>
  );
}
