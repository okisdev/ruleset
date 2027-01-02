import type { PageDirectory as Directory, Place } from 'atlas-pipeline/formats';
import { BuildingIcon, MapPinIcon, NetworkIcon, ShapesIcon } from '@mokiea/react/icon';
import { useEffect, useState } from 'react';
import { readAddress } from '../lookup/address.ts';
import { type Holder, holderAt, placeAt } from '../lookup/tables.ts';
import { readPlaces, readTable } from '../search/read.ts';
import { isTerritoryItself, placeName } from './directory.ts';
import { useWords } from './language.ts';
import type { Words } from './words/en.ts';
import { Sign } from './mark.tsx';
import { Failed, Looking, None } from './none.tsx';
import { BrandRow, CityRow, Fact, Head, PlaceRow, type Shared } from './panel.tsx';

/** What a file says about the open page, and a way to ask again. */
export interface Asked<T> {
  value?: T;
  failed: boolean;
  retry: () => void;
}

/** Reads the answer for a key, and forgets it when the key changes. */
export function useAsked<T>(key: string | undefined, read: (key: string) => Promise<T>): Asked<T> {
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; value?: T }>();
  useEffect(() => {
    if (!key) return;
    let left = false;
    setAnswer((before) => (before?.key === key && before.value !== undefined ? before : undefined));
    read(key).then(
      (value) => left || setAnswer({ key, value }),
      () => left || setAnswer({ key }),
    );
    return () => {
      left = true;
    };
  }, [key, attempt, read]);
  const own = answer?.key === key ? answer : undefined;
  return { value: own?.value, failed: Boolean(own) && own!.value === undefined, retry: () => setAttempt(attempt + 1) };
}

/** Who has an address, and where it is thought to be. */
export interface Located extends Holder {
  place?: Place;
}

/** The place to show for an address, with its city. Neither adds anything to a territory that is one city. */
export function locate(holder: Located | undefined, { cities }: Directory, words: Words) {
  const { place } = holder ?? {};
  const city = place?.city ? cities.find(({ id }) => id === place.city) : undefined;
  return city && isTerritoryItself(city, words) ? {} : { place, city };
}

export async function readHolder(ip: string): Promise<Located> {
  const address = readAddress(ip);
  const holder = address && (await holderAt(address, readTable));
  if (!holder) throw new Error(`${ip}: no answer`);
  /* The place only adds to the answer, which stands without it. */
  return { ...holder, place: await placeAt(address, holder.country, readPlaces).catch(() => undefined) };
}

export function Waiting({ failed, retry }: Pick<Asked<unknown>, 'failed' | 'retry'>) {
  const words = useWords();
  return failed ? <Failed action={words.retry} onAction={retry} /> : <Looking />;
}

/** Where an address is and who runs it. */
export function Address({
  ip,
  asked,
  directory,
  go,
}: Pick<Shared, 'go'> & { ip: string; asked: Asked<Located>; directory: Directory }) {
  const words = useWords();
  const { value: holder } = asked;
  const { country, asn, network, kind } = holder ?? {};
  const { place, city } = locate(holder, directory, words);
  const brands = holder
    ? [...new Set([holder.service, holder.carrier])].flatMap((id) =>
        directory.brands.filter((brand) => brand.id === id),
      )
    : [];
  return (
    <>
      <Head
        title={ip}
        mark={
          <Sign>
            <NetworkIcon />
          </Sign>
        }
        note={country ? placeName(country, words) : undefined}
        go={go}
      />
      {!holder ? (
        <Waiting {...asked} />
      ) : !country && !asn ? (
        <None sign={<NetworkIcon />}>{words.unlisted}</None>
      ) : (
        <>
          <dl className="facts">
            <Fact sign={<BuildingIcon />} label={words.network} values={network ? [network] : []} />
            <Fact sign={<ShapesIcon />} label={words.networkKind} values={kind ? [words.networkKinds[kind]] : []} />
            <Fact sign={<NetworkIcon />} label={words.asNumber} values={asn ? [`AS${asn}`] : []} />
            <Fact sign={<MapPinIcon />} label={words.near} values={place && !city ? [place.name] : []} />
          </dl>
          <ul className="rows">
            {brands.map((brand) => (
              <BrandRow
                key={brand.id}
                brand={brand}
                place={country && brand.regions.includes(country) ? country : undefined}
                directory={directory}
                go={go}
              />
            ))}
            {city && <CityRow city={city} what={words.near} go={go} />}
            {country && <PlaceRow place={country} go={go} />}
          </ul>
          {place && (
            <a className="credit" href="https://db-ip.com" target="_blank" rel="noopener">
              IP Geolocation by DB-IP
            </a>
          )}
        </>
      )}
    </>
  );
}
