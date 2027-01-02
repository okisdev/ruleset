import { titleOf } from 'atlas-pipeline/languages';
import { MapPinIcon, PhoneIcon, RadioTowerIcon } from '@mokiea/react/icon';
import type { PageDirectory as Directory } from 'atlas-pipeline/formats';
import { type Origin, originOf } from '../lookup/numbers.ts';
import { readNumberTable } from '../search/read.ts';
import { type Asked, Waiting } from './address.tsx';
import { numberText, placeName, territoryOf } from './directory.ts';
import { useWords } from './language.ts';
import { Sign } from './mark.tsx';
import { None } from './none.tsx';
import { BrandRow, CityRow, Fact, Head, PlaceRow, type Shared } from './panel.tsx';

export const originNow = (number: string): Promise<Origin> => originOf(number, readNumberTable);

/** Where a phone number was given out and to whom. */
export function PhoneNumber({
  number,
  asked,
  directory,
  go,
}: Pick<Shared, 'go'> & { number: string; asked: Asked<Origin>; directory: Directory }) {
  const words = useWords();
  const { value: origin } = asked;
  const { place, carrier } = origin ?? {};
  const region = origin?.region ?? territoryOf(number, directory);
  const brand = directory.brands.find(({ id }) => id === carrier?.brand);
  const city = directory.cities.find(({ id }) => id === place?.city);
  return (
    <>
      <Head
        title={numberText(number, directory)}
        mark={
          <Sign>
            <PhoneIcon />
          </Sign>
        }
        note={region && placeName(region, words)}
        go={go}
      />
      {!origin ? (
        <Waiting {...asked} />
      ) : !place && !carrier ? (
        <None sign={<PhoneIcon />}>{words.unknownNumber}</None>
      ) : (
        <dl className="facts">
          <Fact sign={<MapPinIcon />} label={words.givenOutIn} values={place ? [titleOf(place, words.tag)] : []} />
          <Fact
            sign={<RadioTowerIcon />}
            label={words.givenOutTo}
            values={carrier ? [titleOf(carrier, words.tag)] : []}
          />
        </dl>
      )}
      <ul className="rows">
        {brand && <BrandRow brand={brand} place={region} directory={directory} go={go} />}
        {city && <CityRow city={city} go={go} />}
        {region && <PlaceRow place={region} go={go} />}
      </ul>
      {carrier && <p className="credit">{words.moves}</p>}
    </>
  );
}
