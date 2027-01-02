import { kilometers } from 'atlas-pipeline/distance';
import type { PageNetwork } from 'atlas-pipeline/formats';
import type { Point } from 'atlas-pipeline/transport/model';
import { useState } from 'react';
import { inTurn, openNetwork } from '../../transport/data.ts';
import { Waiting } from '../address.tsx';
import { useWords } from '../language.ts';
import type { Shared } from '../panel.tsx';
import { useLoaded } from './hooks.ts';
import { Item, More, placeLit, PlaceRow } from './parts.tsx';

const most = 5;
const within = 1.2;

type Props = Pick<Shared, 'go'> & { networks: PageNetwork[]; position: Point };

/** The stops and the station that are closest to something on the map, in every network of its territory. */
export function Nearby({ networks, position, go }: Props) {
  const { transport: l } = useWords();
  const ids = networks.map(({ id }) => id);
  const near = useLoaded(ids.length ? [...ids, ...position].join(' ') : undefined, async () => {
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
  if (!near.value) return <Waiting {...near} />;
  if (!near.value.length) return <p className="note">{l.noneNear}</p>;
  return (
    <ul className="rows">
      {near.value.map(({ net, place, distance }) => (
        <Item key={`${net.entry.id} ${place.id}`} lit={placeLit(place)}>
          <PlaceRow
            net={net}
            place={place}
            to={{ network: net.entry.id, stop: place.id }}
            go={go}
            detail={[net.signs(place)[0], place.road].filter(Boolean).join(' · ') || undefined}
          >
            {l.metres(1000 * distance)}
          </PlaceRow>
        </Item>
      ))}
    </ul>
  );
}

/** The same at the end of a card, for who asks. */
export function NearbyLater(props: Props) {
  const { transport: l } = useWords();
  const [asked, ask] = useState(false);
  if (!props.networks.length) return null;
  return (
    <More title={`${l.near} · ${l.straight}`} onOpen={() => ask(true)}>
      {asked && <Nearby {...props} />}
    </More>
  );
}
