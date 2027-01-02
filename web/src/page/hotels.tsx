import { titleOf } from 'atlas-pipeline/languages';
import { BedIcon, BuildingIcon, ChevronRightIcon, GlobeIcon, MapPinIcon, PhoneIcon } from '@mokiea/react/icon';
import type { Hotel, PageBrand as Brand, PageDirectory as Directory } from 'atlas-pipeline/formats';
import { useMemo } from 'react';
import { hotelsUnder } from '../search/read.ts';
import { type Asked, Waiting } from './address.tsx';
import { placeName } from './directory.ts';
import { useWords } from './language.ts';
import { Mark } from './mark.tsx';
import { Fact, Go, Head, type Shared } from './panel.tsx';

/** A hotel with the brand it goes by. */
export interface Stay extends Hotel {
  brand: string;
}

/** A brand and, when it stands for a group, every other brand of the group with hotels. */
export const brandsOf = ({ groups, hotels }: Directory, id: string): string[] => groups[id] ?? (hotels[id] ? [id] : []);

/** How many hotels a brand and its group have in each place, from the most. */
export function hotelCounts(directory: Directory, id: string): Map<string, number> {
  const totals = new Map<string, number>();
  for (const brand of brandsOf(directory, id))
    for (const [place, total] of Object.entries(directory.hotels[brand]))
      totals.set(place, (totals.get(place) ?? 0) + total);
  return new Map([...totals].sort(([, a], [, b]) => b - a));
}

export const readHotels = (ids: string): Promise<Stay[]> =>
  Promise.all(
    ids.split(' ').map((brand) => hotelsUnder(brand).then((hotels) => hotels.map((hotel) => ({ ...hotel, brand })))),
  ).then((lists) => lists.flat());

/** The brands of a group, each with its hotels here. The one that is open stands among them without a link. */
export function GroupBrands({ directory, route, go, brand }: Shared & { brand: Brand }) {
  const { place } = route;
  const words = useWords();
  const members = useMemo(
    () =>
      brandsOf(directory, brand.id)
        .map((id) => {
          const places = directory.hotels[id];
          const total = place ? (places[place] ?? 0) : Object.values(places).reduce((sum, placed) => sum + placed, 0);
          return { total, member: directory.brands.find((other) => other.id === id)! };
        })
        .filter(({ total }) => total)
        .sort((a, b) => b.total - a.total),
    [directory, brand, place],
  );
  if (!members.some(({ member }) => member.id !== brand.id)) return null;
  return (
    <section>
      <h2>
        <BedIcon />
        {words.data.brands}
      </h2>
      <ul className="rows">
        {members.map(({ member, total }) => {
          const own = member.id === brand.id;
          const row = (
            <>
              <Mark brand={member} size={24} />
              <b>{titleOf(member, words.tag)}</b>
              <small>{words.hotels(total)}</small>
              {!own && <ChevronRightIcon />}
            </>
          );
          return (
            <li key={member.id}>
              {own ? (
                <div>{row}</div>
              ) : (
                <Go to={{ place, id: member.id }} go={go}>
                  {row}
                </Go>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The hotels of a brand in one place, by city. */
export function HotelList({ route, go, brand, asked }: Shared & { brand: Brand; asked: Asked<Stay[]> }) {
  const { place } = route;
  const words = useWords();
  const here = useMemo(
    () =>
      asked.value
        ?.filter((hotel) => hotel.brand === brand.id && hotel.region === place)
        .sort(
          (a, b) =>
            a.city.localeCompare(b.city, 'en') || titleOf(a, words.tag).localeCompare(titleOf(b, words.tag), words.tag),
        ),
    [asked.value, brand, place, words],
  );
  if (!here) return <Waiting {...asked} />;
  return (
    <ul className="rows">
      {here.map((hotel) => (
        <li key={hotel.id}>
          <Go to={{ place, id: brand.id, hotel: hotel.id }} go={go}>
            <i aria-hidden>
              <BedIcon />
            </i>
            <b>{titleOf(hotel, words.tag)}</b>
            <small>{hotel.city}</small>
          </Go>
        </li>
      ))}
    </ul>
  );
}

export function HotelCard({ go, brand, hotel }: Pick<Shared, 'go'> & { brand: Brand; hotel: Stay }) {
  const words = useWords();
  const { region, city, address, phone, url, position } = hotel;
  const title = titleOf(hotel, words.tag);
  return (
    <>
      <Head
        title={title}
        mark={<Mark brand={brand} size={36} />}
        note={[hotel.names.en, city, placeName(region, words)]
          .filter((part, index, all) => part && part !== title && all.indexOf(part) === index)
          .join(' · ')}
        back={{ place: region, id: brand.id }}
        go={go}
      />
      <dl className="facts">
        <Fact sign={<BuildingIcon />} label={words.address} values={address ? [address] : []} />
        <Fact
          sign={<PhoneIcon />}
          label={words.phone}
          values={phone ? [phone] : []}
          href={(number) => `tel:${number}`}
        />
        <Fact
          sign={<GlobeIcon />}
          label={words.website}
          values={url ? [url] : []}
          href={(address) => address}
          show={(address) => new URL(address).hostname.replace(/^www\./, '')}
        />
        <Fact sign={<MapPinIcon />} label={words.position} values={[position.toReversed().join(', ')]} />
      </dl>
    </>
  );
}
