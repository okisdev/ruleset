import { titleOf } from 'atlas-pipeline/languages';
import { Button } from '@mokiea/react/button';
import { BuildingIcon, MapPinIcon, PhoneIcon, StoreIcon } from '@mokiea/react/icon';
import type { PageBrand as Brand, Store } from 'atlas-pipeline/formats';
import { useMemo, useState } from 'react';
import { storesUnder } from '../search/read.ts';
import { type Asked, Waiting } from './address.tsx';
import { placeName } from './directory.ts';
import type { Stay } from './hotels.tsx';
import { useWords } from './language.ts';
import { Mark } from './mark.tsx';
import { Fact, Go, Head, type Shared } from './panel.tsx';

/** How many more rows each press adds. Some brands have twenty thousand stores in one place. */
const STEP = 100;
/** How many rows to show, and a button for more. */
export function useMore(total: number) {
  const words = useWords();
  const [shown, setShown] = useState(STEP);
  const more = shown < total && (
    <Button className="again" onClick={() => setShown(shown + STEP)}>
      {words.more}
    </Button>
  );
  return { shown, more };
}

/** Reads the stores of a brand in a place, written as `shell hk`. */
export function readShops(key: string): Promise<Shop[]> {
  const [brand, region] = key.split(' ');
  return storesUnder(brand, region).then((stores) => stores.map((store) => ({ ...store, brand, region })));
}
export interface Shop extends Store {
  brand: string;
  region: string;
}

/** What to call a store, which the chain can name like itself. */
export const shopName = ({ names = {}, address, city, id }: Store) => Object.values(names)[0] ?? address ?? city ?? id;
/** The point that the map draws for a store. */
export const pointOf = (shop: Shop): Stay => ({
  ...shop,
  names: shop.names ?? { en: shopName(shop) },
  city: shop.city ?? '',
});

/** The stores of a brand in the open place, by city. The map shows all of them at once. */
export function StoreList({ go, brand, asked }: Pick<Shared, 'go'> & { brand: Brand; asked: Asked<Shop[]> }) {
  const words = useWords();
  const listed = useMemo(() => {
    const { compare } = new Intl.Collator(words.tag);
    return asked.value?.toSorted(
      (a, b) =>
        Number(!a.city) - Number(!b.city) || compare(a.city ?? '', b.city ?? '') || compare(shopName(a), shopName(b)),
    );
  }, [asked.value, words]);
  const { shown, more } = useMore(listed?.length ?? 0);
  if (!listed) return <Waiting {...asked} />;
  return (
    <>
      <ul className="rows">
        {listed.slice(0, shown).map((shop) => (
          <li key={shop.id}>
            <Go to={{ place: shop.region, id: brand.id, store: shop.id }} go={go}>
              <i aria-hidden>
                <StoreIcon />
              </i>
              <b>{shopName(shop)}</b>
              <small>{shop.city}</small>
            </Go>
          </li>
        ))}
      </ul>
      {more}
    </>
  );
}

export function StoreCard({ go, brand, shop }: Pick<Shared, 'go'> & { brand: Brand; shop: Shop }) {
  const words = useWords();
  const { region, names, city, address, phone, position } = shop;
  return (
    <>
      <Head
        title={names ? shopName(shop) : titleOf(brand, words.tag)}
        mark={<Mark brand={brand} size={36} />}
        note={[city, placeName(region, words)]
          .filter((part, index, all) => part && all.indexOf(part) === index)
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
          href={(number) => `tel:${number.replaceAll(/[^+\d]/g, '')}`}
        />
        <Fact sign={<MapPinIcon />} label={words.position} values={[position.toReversed().join(', ')]} />
      </dl>
    </>
  );
}
