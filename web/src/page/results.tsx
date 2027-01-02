import type { PageDirectory as Directory } from 'atlas-pipeline/formats';
import { LocomotiveIcon, PlaneIcon, LandmarkIcon, MapPinIcon, NetworkIcon, PhoneIcon } from '@mokiea/react/icon';
import { useEffect, useRef, type ReactNode } from 'react';
import type { Hit, Subject } from '../search/hit.ts';
import { isHan } from '../search/text.ts';
import { type About, aboutOf, cityMark, isTerritoryItself, numberText, placeName, typeName } from './directory.ts';
import { AirportIcon, Flag, KindIcon, ModeIcon, OrganizationIcon, PlaceIcon, StationIcon } from './icons.tsx';
import { useWords } from './language.ts';
import { Mark } from './mark.tsx';
import { writtenName } from './number.tsx';
import { Note } from './panel.tsx';
import { hrefOf } from './route.ts';
import type { Words } from './words/en.ts';

interface Row extends About {
  icon: ReactNode;
  title: string;
}

function rowOf(subject: Subject, directory: Directory, words: Words): Row {
  const place = (code: string | null | undefined) => (code ? placeName(code, words) : undefined);
  const networkName = (id: string) => directory.transport.find((network) => network.id === id)?.[words.field];
  if ('operator' in subject)
    return {
      icon: <LandmarkIcon />,
      title: subject.operator[words.field],
      what: words.transport.operator,
      where: networkName(subject.network),
    };
  if ('trip' in subject) return { icon: <LocomotiveIcon />, title: subject.trip, what: networkName(subject.network) };
  if ('network' in subject) {
    const { network } = subject;
    return { icon: <ModeIcon mode={network.modes[0]} />, title: network[words.field], what: words.transport.network };
  }
  if ('transport' in subject) {
    const { network, kind, mode, code, name, zh = name, zhHant = zh } = subject.transport;
    return {
      icon: kind === 'line' ? <ModeIcon mode={mode} /> : <PlaceIcon kind={kind} />,
      title: { name, zh, zhHant }[words.field],
      what: code ?? (kind === 'line' ? mode && words.transport.modes[mode] : words.transport.places[kind]),
      code: code ? true : undefined,
      where: networkName(network),
    };
  }
  if ('brand' in subject) {
    const { brand } = subject;
    return {
      icon: <Mark brand={brand} size={24} />,
      title: brand[words.field],
      ...aboutOf(brand, directory, words, subject.place),
    };
  }
  if ('model' in subject)
    return {
      icon: <PlaneIcon />,
      title: subject.mark ?? subject.model,
      what: subject.mark ? subject.model : words.plane.type,
    };
  if ('airport' in subject)
    return {
      icon: <AirportIcon airport={subject.airport} />,
      title: subject.airport[words.field],
      what: subject.airport.iata ?? (subject.airport.status && words.transport[subject.airport.status]),
      code: subject.airport.iata ? true : undefined,
      where: subject.airport.city[words.field],
    };
  if ('city' in subject)
    return {
      icon: <MapPinIcon />,
      title: subject.city[words.field],
      what: [words.city, cityMark(subject.city, directory, words)].filter(Boolean).join(' '),
      where: place(subject.city.region),
    };
  if ('station' in subject) {
    const { station } = subject;
    const city = directory.cities.find(({ id }) => id === station.city);
    return {
      icon: <StationIcon station={station} />,
      title: writtenName(station, words),
      what: station.code ?? words.station,
      code: station.code ? true : undefined,
      where: city && !isTerritoryItself(city) ? city[words.field] : place(station.region),
    };
  }
  if ('address' in subject) {
    const { address, holder, part } = subject;
    const network = holder.network ?? words.unlisted;
    const brand = directory.brands.find(({ id }) => id === (holder.service ?? holder.carrier));
    return {
      icon: brand ? <Mark brand={brand} size={24} /> : <NetworkIcon />,
      title: part ? network : address,
      what: part ? address : network,
      code: part,
      where: place(holder.country),
    };
  }
  if ('organization' in subject) {
    const { organization } = subject;
    return {
      icon: <OrganizationIcon kind={subject.kind} />,
      title: writtenName(organization, words),
      what: words.organization[subject.kind],
      where: place(organization.region),
    };
  }
  if ('number' in subject) {
    const { number, region, origin } = subject;
    const { place: from, carrier } = origin;
    const brand = directory.brands.find(({ id }) => id === carrier?.brand);
    const run = brand?.[words.field] ?? (carrier && writtenName(carrier, words));
    return {
      icon: brand ? <Mark brand={brand} size={24} /> : <PhoneIcon />,
      title: numberText(number, directory),
      what: from ? undefined : run,
      where: from ? writtenName(from, words) : place(region),
    };
  }
  if ('bic' in subject)
    return {
      icon: <LandmarkIcon />,
      title: words.field !== 'name' && subject.local && isHan(subject.local) ? subject.local : subject.name,
      where: place(subject.place),
    };
  if ('kind' in subject)
    return {
      icon: <KindIcon kind={subject.kind} type={subject.type} />,
      title: subject.type ? typeName(subject.type, directory, words) : words.kind[subject.kind as keyof Words['kind']],
      what: words.category,
    };
  return { icon: <Flag place={subject.place} />, title: placeName(subject.place, words), what: words.region };
}

/** The places a hit is at, to light them up on the map. */
export function placesOf({ subject }: Hit, { transport }: Pick<Directory, 'transport'>): string[] {
  const network =
    'transport' in subject ? subject.transport.network : 'network' in subject ? subject.network : undefined;
  if (network)
    return (typeof network === 'string' ? transport.find(({ id }) => id === network) : network)?.regions ?? [];
  if ('brand' in subject) return subject.place ? [subject.place] : subject.brand.regions;
  if ('airport' in subject) return [subject.airport.region];
  if ('city' in subject) return [subject.city.region];
  if ('station' in subject) return [subject.station.region];
  if ('organization' in subject) return [subject.organization.region];
  if ('number' in subject) return subject.region ? [subject.region] : [];
  if ('address' in subject) return subject.holder.country ? [subject.holder.country] : [];
  return 'place' in subject ? [subject.place] : [];
}

export const LIST = 'results';
export const rowId = (index: number) => `${LIST}-${index}`;

/** One list for everything a search can find. The field keeps the focus, and the current row is the one that opens. */
export function Results({
  hits,
  current,
  onCurrent,
  onOpen,
  directory,
}: {
  hits: Hit[];
  current: number;
  onCurrent: (index: number) => void;
  onOpen: (hit: Hit) => void;
  directory: Directory;
}) {
  const words = useWords();
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.children[current]?.scrollIntoView({ block: 'nearest' });
  }, [hits, current]);
  return (
    <ul className="rows found" id={LIST} role="listbox" aria-label={words.results} ref={list}>
      {hits.map((hit, index) => {
        const { icon, title, what, where, code } = rowOf(hit.subject, directory, words);
        const { evidence } = hit;
        return (
          <li key={hit.key} role="presentation">
            <a
              id={rowId(index)}
              role="option"
              aria-selected={index === current}
              tabIndex={-1}
              href={hrefOf(hit.to)}
              onPointerMove={() => index !== current && onCurrent(index)}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                event.preventDefault();
                onOpen(hit);
              }}
            >
              <i aria-hidden>{icon}</i>
              <b>{title}</b>
              {evidence && ![title, what].some((shown) => shown?.toLowerCase() === evidence.text.toLowerCase()) && (
                <span>
                  {evidence.text.slice(0, evidence.from)}
                  <mark>{evidence.text.slice(evidence.from, evidence.to)}</mark>
                  {evidence.text.slice(evidence.to)}
                </span>
              )}
              <Note what={what} where={where} code={code} />
            </a>
          </li>
        );
      })}
    </ul>
  );
}
