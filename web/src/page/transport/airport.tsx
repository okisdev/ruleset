import type { PageNetwork } from 'atlas-pipeline/formats';
import { useState } from 'react';
import { inTurn, openNetwork } from '../../transport/data.ts';
import { Waiting } from '../address.tsx';
import { useWords } from '../language.ts';
import type { Shared } from '../panel.tsx';
import { useLoaded } from './hooks.ts';
import { LineRow, More, PlaceRow } from './parts.tsx';

/** The stations of an airport and the lines that call there, in every network that reaches it. */
export function AirportLines({
  airport,
  networks,
  go,
}: Pick<Shared, 'go'> & { airport: string; networks: PageNetwork[] }) {
  const { transport: l } = useWords();
  const [asked, ask] = useState(false);
  const ids = networks.filter(({ airports }) => airports?.includes(airport)).map(({ id }) => id);
  const found = useLoaded(asked && ids.length ? [airport, ...ids].join(' ') : undefined, () =>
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
  if (!ids.length) return null;
  return (
    <More title={l.reaching} onOpen={() => ask(true)}>
      {!found.value ? (
        <Waiting {...found} />
      ) : (
        found.value.map(({ net, places, lines }) => {
          const network = net.entry.id;
          return (
            <ul className="rows connections" key={network}>
              {places.map((place) => (
                <li key={place.id}>
                  <PlaceRow
                    net={net}
                    place={place}
                    to={{ network, stop: place.id }}
                    go={go}
                    detail={place.terminals?.join(' · ')}
                  />
                </li>
              ))}
              {lines.map((line) => (
                <li key={line.id}>
                  <LineRow net={net} line={line} to={{ network, line: line.id }} go={go} />
                </li>
              ))}
            </ul>
          );
        })
      )}
    </More>
  );
}
