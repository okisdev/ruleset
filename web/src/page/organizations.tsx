import { CalendarIcon, ChevronRightIcon, EllipsisIcon, GlobeIcon, MapPinIcon } from '@mokiea/react/icon';
import type { Organization, OrganizationKind, PageDirectory as Directory } from 'atlas-pipeline/formats';
import { organizationsAt } from '../search/read.ts';
import { type Asked, useAsked, Waiting } from './address.tsx';
import { isTerritoryItself, placeName } from './directory.ts';
import { OrganizationIcon } from './icons.tsx';
import { type OrganizationSet, PUBLIC } from './kinds.ts';
import { useWords } from './language.ts';
import { Sign } from './mark.tsx';
import { None } from './none.tsx';
import { signOf, titleOf } from 'atlas-pipeline/languages';
import { useMore } from './stores.tsx';
import { BrandRow, CityRow, Fact, FEW, Go, Head, type Shared } from './panel.tsx';

/** Reads the organizations of a place, written as `hospitals hk`. */
export function readOrganizations(key: string): Promise<Organization[]> {
  const [kind, place] = key.split(' ');
  return organizationsAt(kind as OrganizationKind, place);
}

/** The organizations of a place, the best known first. A list among others shows a few and leads to the rest. */
export function OrganizationRows({
  set: { kind, part, type },
  total,
  whole,
  go,
  place,
}: Pick<Shared, 'go'> & { set: OrganizationSet; total: number; whole: boolean; place: string }) {
  const words = useWords();
  const asked = useAsked(`${kind} ${place}`, readOrganizations);
  /* A brand of the directory is listed as one. */
  const listed = asked.value?.filter(({ brand }) => !brand);
  const { shown: most, more } = useMore(listed?.length ?? 0);
  if (!listed)
    return whole ? (
      <li>
        <Waiting {...asked} />
      </li>
    ) : null;
  const shown = whole ? listed.slice(0, most) : listed.length <= FEW + 1 ? listed : listed.slice(0, FEW);
  return (
    <>
      {shown.map((organization) => (
        <li key={organization.id}>
          <Go to={{ place, [part]: organization.id }} go={go}>
            <i aria-hidden>
              <OrganizationIcon kind={kind} />
            </i>
            <b>{titleOf(organization, words.tag)}</b>
            <small>{organization.place}</small>
          </Go>
        </li>
      ))}
      {whole && more && <li>{more}</li>}
      {!whole && shown.length < listed.length && (
        <li>
          <Go to={{ place, kind: PUBLIC.id, type }} go={go}>
            <i aria-hidden>
              <EllipsisIcon />
            </i>
            <b>{words.organizations[kind](total)}</b>
            <ChevronRightIcon />
          </Go>
        </li>
      )}
    </>
  );
}

export function OrganizationCard({
  set: { kind, type },
  id,
  place,
  asked,
  directory,
  go,
}: Pick<Shared, 'go'> & {
  set: OrganizationSet;
  id: string;
  place: string;
  asked: Asked<Organization[]>;
  directory: Directory;
}) {
  const words = useWords();
  const found = asked.value?.find((organization) => organization.id === id);
  const title = titleOf(found, words.tag) ?? words.organization[kind];
  const city = directory.cities.find((city) => city.id === found?.city);
  const brand = directory.brands.find((brand) => brand.id === found?.brand);
  return (
    <>
      <Head
        title={title}
        mark={
          <Sign>
            <OrganizationIcon kind={kind} />
          </Sign>
        }
        note={[found?.names.en, found && signOf(found, words.tag), placeName(place, words)]
          .filter((part, index, all) => part && part !== title && all.indexOf(part) === index)
          .join(' · ')}
        back={{ place, kind: PUBLIC.id, type }}
        go={go}
      />
      {!asked.value ? (
        <Waiting {...asked} />
      ) : !found ? (
        <None>{words.missing}</None>
      ) : (
        <dl className="facts">
          <Fact
            sign={<GlobeIcon />}
            label={words.website}
            values={found.url ? [found.url] : []}
            href={(address) => address}
            show={(address) => new URL(address).hostname.replace(/^www\./, '')}
          />
          <Fact
            sign={<CalendarIcon />}
            label={words.founded}
            values={found.established ? [String(found.established)] : []}
          />
          <Fact
            sign={<MapPinIcon />}
            label={words.city}
            values={city || found.place === placeName(place, words) ? [] : [found.place]}
          />
          <Fact
            sign={<MapPinIcon />}
            label={words.position}
            values={found.near ? [] : [found.position.toReversed().join(', ')]}
          />
        </dl>
      )}
      <ul className="rows">
        {brand && <BrandRow brand={brand} directory={directory} go={go} />}
        {city && !isTerritoryItself(city, words) && <CityRow city={city} go={go} />}
      </ul>
    </>
  );
}
