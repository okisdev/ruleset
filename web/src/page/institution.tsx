import { textsOf } from 'atlas-pipeline/languages';
import { BuildingIcon, IdBadgeIcon, LandmarkIcon } from '@mokiea/react/icon';
import type { PageDirectory as Directory } from 'atlas-pipeline/formats';
import { bicIn } from '../search/live.ts';
import { type Entry, institutionsAt } from '../search/read.ts';
import { type Asked, Waiting } from './address.tsx';
import { placeName } from './directory.ts';
import { useWords } from './language.ts';
import { Sign } from './mark.tsx';
import { None } from './none.tsx';
import { BrandRow, Fact, Head, PlaceRow, type Shared } from './panel.tsx';

/** The entry of a code, or null when nobody listed uses it. */
export const readInstitution = (code: string): Promise<Entry | null> =>
  institutionsAt(code.slice(4, 6).toLowerCase()).then((entries) => entries.find(({ bic }) => bic === code) ?? null);

/** Who holds a SWIFT code. */
export function Institution({
  bic,
  asked,
  directory,
  go,
}: Pick<Shared, 'go'> & { bic: string; asked: Asked<Entry | null>; directory: Directory }) {
  const words = useWords();
  const place = bicIn(bic, directory)?.place;
  const { value: entry } = asked;
  const brands = directory.banks
    .filter(({ bics }) => bics.includes(bic))
    .flatMap(({ id }) => directory.brands.filter((brand) => brand.id === id));
  return (
    <>
      <Head
        title={bic}
        mark={
          <Sign>
            <LandmarkIcon />
          </Sign>
        }
        note={place && placeName(place, words)}
        go={go}
      />
      {entry === undefined ? (
        <Waiting {...asked} />
      ) : !entry ? (
        <None>{words.unknownCode}</None>
      ) : (
        <dl className="facts">
          <Fact sign={<BuildingIcon />} label={words.legalName} values={textsOf(entry)} />
          <Fact sign={<IdBadgeIcon />} label="LEI" values={[entry.lei]} />
        </dl>
      )}
      <ul className="rows">
        {brands.map((brand) => (
          <BrandRow key={brand.id} brand={brand} place={place} directory={directory} go={go} />
        ))}
        {place && <PlaceRow place={place} go={go} />}
      </ul>
    </>
  );
}
