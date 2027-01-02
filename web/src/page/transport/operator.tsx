import type { Line, NamedOperator } from 'atlas-pipeline/transport/model';
import { readIndex } from '../../transport/data.ts';
import { branchesOf } from '../../transport/draw.ts';
import { useAsked } from '../address.tsx';
import { useWords } from '../language.ts';
import { Go } from '../panel.tsx';
import { useMore } from '../stores.tsx';
import { LineRow, lineRoute, More, PlaceRow, placeRoute, type Props } from './parts.tsx';
import { Status } from './status.tsx';

function Stations({ view, route, go, operator }: Props & { operator: string }) {
  const { net } = view;
  const places = net.places.filter(({ operators, kind }) => kind !== 'platform' && operators?.includes(operator));
  const { shown, more } = useMore(places.length);
  return (
    <>
      <ul className="rows connections">
        {places.slice(0, shown).map((place) => (
          <li key={place.id}>
            <PlaceRow net={net} place={place} to={placeRoute(route, place.id)} go={go} />
          </li>
        ))}
      </ul>
      {more}
    </>
  );
}

/** Who runs the trains: its services, the lines that it owns or runs on, and its stations. */
export function OperatorPage(props: Props & { operator: NamedOperator }) {
  const { transport: l, field } = useWords();
  const { view, route, go, operator, directory } = props;
  const { net } = view;
  const index = useAsked(operator.subdivisions && 'index', readIndex);
  const own = net.lines.filter(({ operators }) => operators.includes(operator.id));
  const length = ({ id, places }: Line) => places?.length ?? branchesOf(net, id)[0]?.calls.length ?? 0;
  const services = own.filter(({ role }) => role === 'service').sort((a, b) => length(b) - length(a));
  const tracks = own.filter(({ role }) => role === 'infrastructure');
  const places = net.places.filter(({ operators }) => operators?.includes(operator.id)).length;
  const brand = directory.brands.find(({ id }) => id === operator.id);
  const regions = operator.subdivisions?.map((id) => index.value?.subdivisions[id]?.[field] ?? id.toUpperCase());
  const row = (line: Line) => (
    <li key={line.id}>
      <LineRow net={net} line={line} to={lineRoute(route, line.id)} go={go}>
        {length(line) > 0 && l.stops(length(line))}
      </LineRow>
    </li>
  );
  return (
    <>
      <nav className="chips">
        {brand && (
          <Go go={go} to={{ id: brand.id }}>
            {l.brand}
          </Go>
        )}
        {operator.url && (
          <a href={operator.url} target="_blank" rel="noopener">
            {l.website}
          </a>
        )}
        {operator.status && (
          <a href={operator.status} target="_blank" rel="noopener">
            {l.operatorStatus}
          </a>
        )}
      </nav>
      {regions && regions.length > 0 && <p className="rail-note">{regions.join(' · ')}</p>}
      <Status view={view} lines={own} />
      {services.length > 0 && (
        <section>
          <h2>{l.lines}</h2>
          <ul className="rows connections">{services.map(row)}</ul>
        </section>
      )}
      {tracks.length > 0 && (
        <More title={`${l.infrastructure} · ${tracks.length}`} open={!services.length}>
          <ul className="rows connections">{tracks.map(row)}</ul>
        </More>
      )}
      {places > 0 && (
        <More title={`${l.stations} · ${places}`}>
          <Stations {...props} operator={operator.id} />
        </More>
      )}
    </>
  );
}
