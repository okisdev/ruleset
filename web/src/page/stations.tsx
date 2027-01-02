import { signOf, titleOf } from 'atlas-pipeline/languages';
import type { AccessFile } from '../access.ts';
import { AccessLinks, accessOf } from './access.tsx';
import { Guide, isGuided } from './guide.tsx';
import { BoardingPassIcon, ChevronRightIcon, EllipsisIcon, MapPinIcon } from '@mokiea/react/icon';
import type { Station } from 'atlas-pipeline/formats';
import { type Asked, Waiting } from './address.tsx';
import { isTerritoryItself, networksAt, placeName } from './directory.ts';
import { StationIcon } from './icons.tsx';
import { RAILWAY, TRAVEL } from './kinds.ts';
import { useWords } from './language.ts';
import { Sign } from './mark.tsx';
import { None } from './none.tsx';
import { CityRow, Fact, FEW, Go, Head, type Shared } from './panel.tsx';
import { useMore } from './stores.tsx';
import { Nearby } from './transport/nearby.tsx';
import { openView, viewed } from './views.ts';

export function StationRow({ station, city, go }: { station: Station; city?: string; go: Shared['go'] }) {
  const words = useWords();
  return (
    <li>
      <Go to={{ place: station.region, station: station.id }} go={go}>
        <i aria-hidden>
          <StationIcon station={station} />
        </i>
        <b>{titleOf(station, words.tag)}</b>
        <small>{station.code ?? city}</small>
      </Go>
    </li>
  );
}

/** The stations of a place, the best known first. A list among others shows a few and leads to the rest. */
export function StationRows({
  asked,
  total,
  whole,
  place,
  directory,
  go,
}: Pick<Shared, 'directory' | 'go'> & { asked: Asked<Station[]>; total: number; whole: boolean; place: string }) {
  const words = useWords();
  const { shown: most, more } = useMore(total);
  if (!asked.value)
    return (
      <li>
        <Waiting {...asked} />
      </li>
    );
  const listed = asked.value;
  const shown = listed.slice(0, whole ? most : total <= FEW + 1 ? undefined : FEW);
  const cities = new Map(directory.cities.map((city) => [city.id, city]));
  return (
    <>
      {shown.map((station) => {
        const city = cities.get(station.city ?? '');
        return (
          <StationRow
            key={station.id}
            station={station}
            city={city && !isTerritoryItself(city, words) ? titleOf(city, words.tag) : undefined}
            go={go}
          />
        );
      })}
      {whole && more && <li>{more}</li>}
      {!whole && shown.length < listed.length && (
        <li>
          <Go to={{ place, kind: TRAVEL.id, type: RAILWAY }} go={go}>
            <i aria-hidden>
              <EllipsisIcon />
            </i>
            <b>{words.stations(total)}</b>
            <ChevronRightIcon />
          </Go>
        </li>
      )}
    </>
  );
}

export function StationCard({
  directory,
  route,
  go,
  id,
  place,
  asked,
  access,
}: Shared & { id: string; place: string; asked: Asked<Station[]>; access: Asked<AccessFile> }) {
  const words = useWords();
  const doors = accessOf(access.value, { station: id });
  const guided = isGuided(directory, { station: id });
  const near = networksAt(directory, place);
  const views = viewed({ place, station: id }, [
    { key: 'facts', label: words.facts },
    doors.length > 0 && { key: 'doors', label: words.entrances, count: doors.length },
    guided && { key: 'guide', label: words.guide.access },
    near.length > 0 && { key: 'near', label: words.transport.around },
  ]);
  const open = openView(views, route);
  const station = asked.value?.find((station) => station.id === id);
  const title = titleOf(station, words.tag) ?? words.station;
  const city = directory.cities.find((city) => city.id === station?.city);
  const networks = directory.transport.filter(({ id }) => station?.networks?.includes(id));
  return (
    <>
      <Head
        title={title}
        mark={<Sign>{station && <StationIcon station={station} />}</Sign>}
        note={[station && signOf(station, words.tag), station?.names.en, placeName(place, words)]
          .filter((part, index, all) => part && part !== title && all.indexOf(part) === index)
          .join(' · ')}
        back={{ place, kind: TRAVEL.id, type: RAILWAY }}
        views={station ? views : undefined}
        view={open}
        wide={doors.length > FEW || guided}
        go={go}
      />
      {!asked.value ? (
        <Waiting {...asked} />
      ) : !station ? (
        <None>{words.missing}</None>
      ) : open === 'doors' ? (
        <AccessLinks points={doors} go={go} region={place} />
      ) : open === 'guide' ? (
        <Guide directory={directory} go={go} station={station.id} />
      ) : open === 'near' ? (
        <Nearby key={station.id} networks={near} position={station.position} go={go} />
      ) : (
        <>
          <dl className="facts">
            <Fact sign={<BoardingPassIcon />} label={words.stationCode} values={station.code ? [station.code] : []} />
            <Fact sign={<MapPinIcon />} label={words.position} values={[station.position.toReversed().join(', ')]} />
          </dl>
          {networks.length > 0 && (
            <nav className="chips">
              {networks.map((network) => (
                <Go key={network.id} to={{ network: network.id, stop: station.id }} go={go}>
                  <StationIcon station={station} />
                  {titleOf(network, words.tag)}
                  <ChevronRightIcon />
                </Go>
              ))}
            </nav>
          )}
          {city && !isTerritoryItself(city, words) && (
            <ul className="rows">
              <CityRow city={city} go={go} />
            </ul>
          )}
        </>
      )}
    </>
  );
}
