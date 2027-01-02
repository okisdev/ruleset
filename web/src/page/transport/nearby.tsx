import { kilometers } from 'atlas-pipeline/distance';
import type { PageNetwork } from 'atlas-pipeline/formats';
import type { Point } from 'atlas-pipeline/transport/model';
import { useState } from 'react';
import { inTurn, openNetwork } from '../../transport/data.ts';
import { Waiting } from '../address.tsx';
import { useWords } from '../language.ts';
import type { Shared } from '../panel.tsx';
import { useLoaded } from './hooks.ts';
import { More, PlaceRow } from './parts.tsx';

const most = 5;
const within = 1.2;

/** The stops and the station that are closest to something on the map, in every network of its territory. */
export function Nearby({ networks, position, go }: Pick<Shared, 'go'> & { networks: PageNetwork[]; position: Point }) {
  const { transport: l } = useWords();
  const [asked, ask] = useState(false);
  const ids = networks.map(({ id }) => id);
  const near = useLoaded(asked && ids.length ? [...ids, ...position].join(' ') : undefined, async () => {
    const places = (await inTurn(ids, openNetwork))
      .flatMap((net) =>
        net.places.flatMap((place) => {
          if (!place.position || (place.kind !== 'station' && place.kind !== 'stop')) return [];
          const distance = kilometers(position, place.position);
          return distance <= within ? [{ net, place, distance }] : [];
        }),
      )
      .sort((a, b) => a.distance - b.distance);
    const station = places.find(({ place }) => place.kind === 'station');
    const first = places.slice(0, most);
    return station && !first.includes(station) ? [...first, station] : first;
  });
  if (!ids.length) return null;
  return (
    <More title={`${l.near} · ${l.straight}`} onOpen={() => ask(true)}>
      {!near.value ? (
        <Waiting {...near} />
      ) : near.value.length ? (
        <ul className="rows connections">
          {near.value.map(({ net, place, distance }) => (
            <li key={`${net.entry.id} ${place.id}`}>
              <PlaceRow
                net={net}
                place={place}
                to={{ network: net.entry.id, stop: place.id }}
                go={go}
                detail={[net.signs(place)[0], place.road].filter(Boolean).join(' · ') || undefined}
              >
                {l.metres(1000 * distance)}
              </PlaceRow>
            </li>
          ))}
        </ul>
      ) : (
        <p>{l.noneNear}</p>
      )}
    </More>
  );
}
