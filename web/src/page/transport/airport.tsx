import type { PageNetwork } from 'atlas-pipeline/formats';
import { inTurn, openNetwork } from '../../transport/data.ts';
import { Waiting } from '../address.tsx';
import type { Shared } from '../panel.tsx';
import { useLoaded } from './hooks.ts';
import { Item, LineRow, placeLit, PlaceRow } from './parts.tsx';

/** The networks with a station at an airport. */
export const reaching = (networks: PageNetwork[], airport: string) =>
  networks.filter(({ airports }) => airports?.includes(airport));

/** The stations of an airport and the lines that call there, in every network that reaches it. */
export function AirportLines({
  airport,
  networks,
  go,
}: Pick<Shared, 'go'> & { airport: string; networks: PageNetwork[] }) {
  const ids = reaching(networks, airport).map(({ id }) => id);
  const found = useLoaded(ids.length ? [airport, ...ids].join(' ') : undefined, () =>
    inTurn(ids, openNetwork).then((nets) =>
      nets.map((net) => {
        const places = net.places.filter((place) => place.airport === airport);
        const role = net.entry.counts.services ? 'service' : 'infrastructure';
        return {
          net,
          places,
          lines: net.linesAt(
            places.flatMap(({ id }) => net.members(id)),
            role,
          ),
        };
      }),
    ),
  );
  if (!found.value) return <Waiting {...found} />;
  return (
    <ul className="rows">
      {found.value.flatMap(({ net, places, lines }) => {
        const network = net.entry.id;
        return [
          ...places.map((place) => (
            <Item key={`${network} ${place.id}`} lit={placeLit(place)}>
              <PlaceRow
                net={net}
                place={place}
                to={{ network, stop: place.id }}
                go={go}
                detail={place.terminals?.join(' · ')}
              />
            </Item>
          )),
          ...lines.map((line) => (
            <Item key={`${network} ${line.id}`}>
              <LineRow net={net} line={line} to={{ network, line: line.id }} go={go} />
            </Item>
          )),
        ];
      })}
    </ul>
  );
}
