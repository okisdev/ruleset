import { titleOf } from 'atlas-pipeline/languages';
import { MapIcon } from '@mokiea/react/icon';
import { areaRegions, type AreaFile } from '../areas.ts';
import { type Asked, useAsked, Waiting } from './address.tsx';
import { areasAt, citiesIn, readAreas } from './area-map.ts';
import { placeName } from './directory.ts';
import { useWords } from './language.ts';
import { Sign } from './mark.tsx';
import { None } from './none.tsx';
import { signs } from './map-signs.tsx';
import { pointRoute, pointKey, type MapPoint } from './points.ts';
import { Go, AreaRow, CityRow, Head, PlaceRow, type Shared } from './panel.tsx';
import { useMore } from './stores.tsx';

export function useAreas(region?: string) {
  return useAsked(region && areaRegions.has(region) ? region : undefined, readAreas);
}

function Places({ title, points, go }: Pick<Shared, 'go'> & { title: string; points: MapPoint[] }) {
  const words = useWords();
  const { shown, more } = useMore(points.length);
  return (
    <details>
      <summary>
        {title} · {points.length.toLocaleString(words.tag)}
      </summary>
      <ul className="rows">
        {points.slice(0, shown).map((p) => {
          const Icon = signs[p.type];
          return (
            <li key={pointKey(p)}>
              <Go go={go} to={pointRoute(p)}>
                <i aria-hidden>
                  <Icon />
                </i>
                <b>{titleOf(p, words.tag)}</b>
              </Go>
            </li>
          );
        })}
        {more && <li>{more}</li>}
      </ul>
    </details>
  );
}
export function AreaCard({
  route,
  directory,
  go,
  areas,
  points,
}: Shared & { areas: Asked<AreaFile>; points?: MapPoint[] }) {
  const words = useWords();
  const { place, area } = route;
  const { value } = areas;
  const all = area === 'all';
  const current = value?.features.find(({ properties }) => properties.id === area)?.properties;
  const center =
    route.city && all ? directory.cities.find((c) => c.id === route.city && c.region === place) : undefined;
  const list = all && value ? areasAt(value, route.city) : [];
  const cities = current ? citiesIn(current, directory.cities) : [];
  const parent = current?.level === 'district' ? cities[0] : center;
  const district = Boolean(route.city) || list[0]?.level === 'district';
  const rows = [...list, ...cities].sort((a, b) =>
    titleOf(a, words.tag).localeCompare(titleOf(b, words.tag), words.tag),
  );
  const { shown, more } = useMore(rows.length);
  const supported = place && areaRegions.has(place);
  const groups =
    points &&
    Map.groupBy(points, ({ type }) => {
      switch (type) {
        case 'university':
          return words.organization.universities;
        case 'hospital':
          return words.organization.hospitals;
        case 'hotel':
          return words.kind.stay;
        case 'store':
          return words.outlets;
        default:
          return words.station;
      }
    });
  const title =
    titleOf(current, words.tag) ?? (all && value ? (district ? words.districts : words.divisions) : words.areas);
  return (
    <>
      <Head
        title={title}
        mark={
          <Sign>
            <MapIcon />
          </Sign>
        }
        note={titleOf(parent, words.tag) ?? (supported && placeName(place, words))}
        wide
        back={parent ? { place, city: parent.id } : { place, area: current ? 'all' : undefined }}
        go={go}
      />
      {!supported || (value && ((!all && !current) || (all && route.city && !center))) ? (
        <None>{words.missing}</None>
      ) : !value ? (
        <Waiting {...areas} />
      ) : (
        <>
          {groups && (
            <section className="guide">
              {[...groups].map(([label, items]) => (
                <Places key={label} title={label} points={items} go={go} />
              ))}
            </section>
          )}
          {!rows.length && <None>{words.empty}</None>}
          <ul className="rows">
            {rows
              .slice(0, shown)
              .map((row) =>
                'level' in row ? (
                  <AreaRow key={row.id} area={row} go={go} />
                ) : (
                  <CityRow key={row.id} city={row} go={go} />
                ),
              )}
            {more && <li>{more}</li>}
            {current && <PlaceRow place={place} go={go} />}
          </ul>
          <small className="credit">
            <a href="/areas/NOTICE.txt" target="_blank" rel="noreferrer">
              {words.guide.source}
            </a>
          </small>
        </>
      )}
    </>
  );
}
