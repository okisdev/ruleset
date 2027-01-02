import { textIn } from 'atlas-pipeline/languages';
import type { Line, NamedOperator } from 'atlas-pipeline/transport/model';
import { readIndex } from '../../transport/data.ts';
import { branchesOf } from '../../transport/draw.ts';
import { useAsked } from '../address.tsx';
import { useWords } from '../language.ts';
import { None } from '../none.tsx';
import { Go } from '../panel.tsx';
import { useMore } from '../stores.tsx';
import { Item, lineLit, LineRow, lineRoute, placeLit, PlaceRow, placeRoute, type Props } from './parts.tsx';
import { Status } from './status.tsx';

function Stations({ view, route, go, operator }: Props & { operator: string }) {
  const { net } = view;
  const places = net.places.filter(({ operators, kind }) => kind !== 'platform' && operators?.includes(operator));
  const { shown, more } = useMore(places.length);
  return (
    <>
      <ul className="rows">
        {places.slice(0, shown).map((place) => (
          <Item key={place.id} lit={placeLit(place)}>
            <PlaceRow net={net} place={place} to={placeRoute(route, place.id)} go={go} />
          </Item>
        ))}
      </ul>
      {more}
    </>
  );
}

/** Who runs the trains: its services, the lines that it owns or runs on, and its stations. */
export function OperatorPage(props: Props & { operator: NamedOperator; open: string }) {
  const { transport: l, tag } = useWords();
  const { view, route, go, operator, directory, open } = props;
  const { net } = view;
  const index = useAsked(operator.subdivisions && 'index', readIndex);
  const own = net.lines.filter(({ operators }) => operators.includes(operator.id));
  const length = ({ id, places }: Line) => places?.length ?? branchesOf(net, id)[0]?.calls.length ?? 0;
  const brand = directory.brands.find(({ id }) => id === operator.id);
  const regions = operator.subdivisions?.map((id) => textIn(index.value?.subdivisions[id], tag) ?? id.toUpperCase());
  const rows = (role: Line['role']) => (
    <ul className="rows">
      {own
        .filter((line) => line.role === role)
        .sort((a, b) => length(b) - length(a))
        .map((line) => (
          <Item key={line.id} lit={lineLit(line.id)}>
            <LineRow net={net} line={line} to={lineRoute(route, line.id)} go={go}>
              {length(line) > 0 && l.stops(length(line))}
            </LineRow>
          </Item>
        ))}
    </ul>
  );
  const body = {
    lines: () => rows('service'),
    tracks: () => rows('infrastructure'),
    stations: () => <Stations {...props} operator={operator.id} />,
    status: () => <Status view={view} lines={own} />,
  }[open];
  return (
    <>
      {body ? body() : <None>{l.nothing}</None>}
      <footer>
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
        {regions && regions.length > 0 && <p className="note">{regions.join(' · ')}</p>}
      </footer>
    </>
  );
}
