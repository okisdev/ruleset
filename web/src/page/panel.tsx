import { titleOf } from 'atlas-pipeline/languages';
import { areaRegions, type Area, type AreaFile } from '../areas.ts';
import type { AccessFile } from '../access.ts';
import { AccessLinks, accessOf } from './access.tsx';
import { areasAt, regionOf } from './area-map.ts';
import { FleetLink } from './aircraft.tsx';
import { Guide, isGuided } from './guide.tsx';
import type {
  Airport,
  OrganizationKind,
  Station,
  PageBrand as Brand,
  PageCity as City,
  PageDirectory as Directory,
} from 'atlas-pipeline/formats';
import { IconButton } from '@mokiea/react/button';
import { CopyButton } from '@mokiea/react/copy-field';
import { Root as Tabs } from '@mokiea/react/tabs';
import {
  BanknoteIcon,
  BoardingPassIcon,
  CarIcon,
  ClockIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EllipsisIcon,
  GlobeIcon,
  LandmarkIcon,
  MapIcon,
  MapPinIcon,
  NetworkIcon,
  PhoneIcon,
  PlugIcon,
  RouterIcon,
  SimCardIcon,
  UsersIcon,
  XIcon,
} from '@mokiea/react/icon';
import { Fragment, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import {
  type About,
  aboutOf,
  airportsAt,
  BASE,
  callingCode,
  cityMark,
  emergencyOf,
  isAt,
  networksAt,
  NOWHERE,
  operators,
  placeName,
  sizeOf,
  stationsIn,
  typeName,
} from './directory.ts';
import { airportRoute } from '../search/names.ts';
import type { Asked } from './address.tsx';
import { StationRow, StationRows } from './stations.tsx';
import { OrganizationRows } from './organizations.tsx';
import { type Shop, StoreList, useMore } from './stores.tsx';
import { GroupBrands, hotelCounts, HotelList, type Stay } from './hotels.tsx';
import { AIRPORT, ALL_KINDS, kindOf, ORGANIZATIONS, PUBLIC, RAILWAY, TRAVEL, type Kind } from './kinds.ts';
import { AirportIcon, Flag, KindIcon, ModeIcon } from './icons.tsx';
import { useWords } from './language.ts';
import { AirlineFacts, RouteLink, type Routes, Serving } from './flight-panel.tsx';
import { Mark, Sign } from './mark.tsx';
import { None } from './none.tsx';
import { hrefOf, markNow, replace, type Route } from './route.ts';
import { tellCopied } from './tell.ts';
import { AirportLines, reaching } from './transport/airport.tsx';
import { Nearby } from './transport/nearby.tsx';
import { openView, viewed } from './views.ts';

export interface Shared {
  directory: Directory;
  route: Route;
  go: (route: Route) => void;
}

export function Go({
  to,
  go,
  children,
  ...rest
}: {
  to: Route;
  go: Shared['go'];
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <a
      {...rest}
      data-item
      href={hrefOf(to)}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        go(to);
      }}
    >
      {children}
    </a>
  );
}

/** The end of a row. Where there is no room for what it does, only its place stays. */
export function Note({ what, where, code }: About) {
  return (
    <small className="note">
      {what && (
        <span className="what" data-code={code}>
          &#8203;
          <span>
            {what}
            {where && ' · '}
          </span>
        </span>
      )}
      {where && <span>{where}</span>}
    </small>
  );
}

export function BrandRow({
  brand,
  place,
  directory,
  go,
}: Pick<Shared, 'directory' | 'go'> & { brand: Brand; place?: string }) {
  const words = useWords();
  return (
    <li>
      <Go to={{ id: brand.id, place }} go={go}>
        <Mark brand={brand} size={24} />
        <b>{titleOf(brand, words.tag)}</b>
        <Note {...aboutOf(brand, directory, words, place)} />
      </Go>
    </li>
  );
}
export function AreaRow({ area, go }: { area: Area; go: Shared['go'] }) {
  const words = useWords();
  return (
    <li>
      <Go to={{ place: area.region, area: area.id }} go={go}>
        <i aria-hidden>
          <MapIcon />
        </i>
        <b>{titleOf(area, words.tag)}</b>
        {area.level === 'region' && area.subdivision && <small>{area.subdivision}</small>}
      </Go>
    </li>
  );
}

export function PlaceRow({ place, go }: Pick<Shared, 'go'> & { place: string }) {
  const words = useWords();
  return (
    <li>
      <Go to={{ place }} go={go}>
        <i aria-hidden>
          <Flag place={place} />
        </i>
        <b>{placeName(place, words)}</b>
        <Note what={words.region} />
      </Go>
    </li>
  );
}

/** The place of a chip in the order that chips appear in. */
const turn = (index: number) => ({ '--turn': index }) as CSSProperties;

export function CityRow({ city, what, go }: Pick<Shared, 'go'> & { city: City; what?: string }) {
  const words = useWords();
  return (
    <li>
      <Go to={cityRoute(city)} go={go}>
        <i aria-hidden>
          <MapPinIcon />
        </i>
        <b>{titleOf(city, words.tag)}</b>
        <Note what={what ?? words.city} />
      </Go>
    </li>
  );
}

/** A view of the open page, which is an address of its own. */
export interface View {
  key: string;
  label: string;
  count?: number;
  /** There is something in it that the reader should not miss. */
  dot?: boolean;
  to: Route;
}

/** The head of a page with the views that it has. It stays while they scroll, and is all that a folded panel shows. */
export function Head({
  title,
  note,
  brief,
  mark,
  back,
  actions,
  views = [],
  view,
  wide,
  go,
}: {
  title: string;
  note?: ReactNode;
  /** Takes the place of the note while the panel is folded. */
  brief?: ReactNode;
  mark?: ReactNode;
  back?: Route;
  actions?: ReactNode;
  views?: View[];
  /** The key of the open view. */
  view?: string;
  /** The page has lists, which stand side by side where there is room. */
  wide?: boolean;
  go: Shared['go'];
}) {
  const words = useWords();
  const { found } = markNow();
  return (
    <header data-wide={wide || undefined}>
      <div className="head">
        {(found || back) && (
          <IconButton
            data-back
            label={words.back}
            size="sm"
            icon={<ChevronLeftIcon />}
            onClick={() => (found ? history.back() : go(back!))}
          />
        )}
        {mark}
        <div data-brief={Boolean(brief) || undefined}>
          <h1>{title}</h1>
          {note && <p>{note}</p>}
          {brief && <p className="brief">{brief}</p>}
        </div>
        {actions && <div className="actions">{actions}</div>}
        <IconButton label={words.close} size="sm" icon={<XIcon />} onClick={() => go({})} />
      </div>
      {views.length > 1 && (
        <Tabs
          label={words.views}
          value={view ?? views[0].key}
          options={views.map(({ key, label, count, dot }) => ({ value: key, label, count, dot }))}
          onChange={(key) => replace(views.find((other) => other.key === key)!.to, markNow())}
        />
      )}
    </header>
  );
}

const joined = (parts: ReactNode[]) => {
  const shown = parts.filter(Boolean);
  return (
    shown.length > 0 &&
    shown.map((part, index) => (
      <Fragment key={index}>
        {index > 0 && ' · '}
        {part}
      </Fragment>
    ))
  );
};

/** Every kind with something here. */
/** What a visitor needs to know about a place. */
function Basics({ directory, place }: Pick<Shared, 'directory'> & { place: string }) {
  const words = useWords();
  const {
    currencies = [],
    plugs = [],
    voltage,
    drives,
  } = directory.territories.find(({ region }) => region === place) ?? {};
  const currency = new Intl.DisplayNames(words.tag, { type: 'currency' });
  return (
    <dl className="facts">
      <Fact
        sign={<BanknoteIcon />}
        label={words.currency}
        values={currencies.map((code) => `${currency.of(code)} ${code}`)}
      />
      <Fact sign={<PhoneIcon />} label={words.emergency} values={emergencyOf(directory, place, words)} />
      <Fact
        sign={<PlugIcon />}
        label={words.sockets}
        values={plugs.length ? [[plugs.join(words.comma), voltage && `${voltage} V`].filter(Boolean).join(' · ')] : []}
      />
      <Fact sign={<CarIcon />} label={words.traffic} values={drives ? [words.drives[drives]] : []} />
    </dl>
  );
}

export function Kinds({ directory, route, go }: Shared) {
  const { place } = route;
  const words = useWords();
  const networks = place ? directory.networks[place] : undefined;
  const codes = place ? directory.bics[place] : undefined;
  const calling = directory.callingCodes.find(({ region }) => region === place);
  const counts = useMemo(() => {
    const totals = new Map<Kind, number>();
    const count = (kind: Kind, more: number) => more && totals.set(kind, (totals.get(kind) ?? 0) + more);
    const runs = operators(directory);
    for (const brand of directory.brands) if (isAt(brand, place) && !runs.has(brand.id)) count(kindOf(brand), 1);
    for (const { kind } of ORGANIZATIONS) count(PUBLIC, organizationsIn(directory, kind, place));
    count(TRAVEL, airportsAt(directory, place).length + stationsIn(directory, place));
    return totals;
  }, [directory, place]);
  return (
    <>
      {place && (
        <Head
          title={placeName(place, words)}
          mark={
            <Sign>
              <Flag place={place} />
            </Sign>
          }
          note={joined([
            calling && callingCode(calling),
            networks && <a href={`/latest/networks/countries/${place}.txt`}>{words.ranges(networks)}</a>,
            codes && <a href={`/latest/catalog/bics/${place}.json`}>{words.swiftCodes(codes)}</a>,
          ])}
          go={go}
        />
      )}
      <nav className="chips" aria-label={words.kinds}>
        {networksAt(directory, place).map((network) => (
          <Go key={network.id} to={{ network: network.id }} go={go}>
            <ModeIcon mode={network.modes[0]} />
            {titleOf(network, words.tag)}
          </Go>
        ))}
        {ALL_KINDS.filter((kind) => counts.has(kind)).map((kind, index) => (
          <Go key={kind.id} style={turn(index)} to={{ place, kind: kind.id }} go={go}>
            <KindIcon kind={kind.id} />
            {words.kind[kind.id]}
            {place && <span>{counts.get(kind)}</span>}
          </Go>
        ))}
        {place && areaRegions.has(place) && (
          <Go style={turn(ALL_KINDS.length)} to={{ place, area: 'all' }} go={go}>
            <MapIcon /> {words.areas}
          </Go>
        )}
      </nav>
      {!counts.size && <None>{words.empty}</None>}
      {place && <Basics directory={directory} place={place} />}
    </>
  );
}

const cityRoute = ({ id, region }: City): Route => ({ place: region, city: id });
function AirportRow({ airport, go }: { airport: Airport; go: Shared['go'] }) {
  const words = useWords();
  return (
    <li>
      <Go to={airportRoute(airport)} go={go}>
        <i aria-hidden>
          <AirportIcon airport={airport} />
        </i>
        <b>{titleOf(airport, words.tag)}</b>
        <small>{airport.iata ?? (airport.status && words.transport[airport.status])}</small>
      </Go>
    </li>
  );
}
/** How many airports a card with other things on it lists. */
export const FEW = 8;
/** Groups with more rows than this together have a view each. */
const FEW_ROWS = 30;

/** One kind. The map shows where it is, and the card who it is once a place is open. */
/** How many universities or hospitals a place has, or all places together. */
const organizationsIn = ({ organizations }: Directory, kind: OrganizationKind, place: string | undefined) =>
  place ? (organizations[kind][place] ?? 0) : Object.values(organizations[kind]).reduce((sum, total) => sum + total, 0);

export function Listing({ directory, route, go, kind, stops }: Shared & { kind: Kind; stops: Asked<Station[]> }) {
  const { place, type } = route;
  const words = useWords();
  /** A place has a view for each type, so it counts them all. */
  const only = place ? undefined : type;
  const members = useMemo(() => {
    const runs = operators(directory);
    return directory.brands.filter((brand) => kindOf(brand) === kind && isAt(brand, place) && !runs.has(brand.id));
  }, [directory, kind, place]);
  const airports = useMemo(
    () =>
      kind === TRAVEL && (!only || only === AIRPORT)
        ? airportsAt(directory, place).toSorted(
            (a, b) => sizeOf(a) - sizeOf(b) || titleOf(a, words.tag).localeCompare(titleOf(b, words.tag), words.tag),
          )
        : [],
    [directory, kind, place, only, words],
  );
  const stations = kind === TRAVEL && (!only || only === RAILWAY) ? stationsIn(directory, place) : 0;
  const sets = useMemo(
    () =>
      ORGANIZATIONS.filter((set) => kind === PUBLIC && (!only || only === set.type))
        .map((set) => ({ set, total: organizationsIn(directory, set.kind, place) }))
        .filter(({ total }) => total),
    [directory, kind, only, place],
  );
  const travels = kind === TRAVEL && (!only || only === RAILWAY) ? networksAt(directory, place) : [];
  const railway = stations > 0 || travels.length > 0;
  const groups = useMemo(() => {
    const byType = new Map<string, Brand[]>();
    if (railway) byType.set(RAILWAY, []);
    if (airports.length) byType.set(AIRPORT, []);
    for (const { set } of sets) byType.set(set.type, []);
    for (const brand of members) byType.set(brand.type ?? '', [...(byType.get(brand.type ?? '') ?? []), brand]);
    const rank = (type: string) => (kind.types.includes(type) ? kind.types.indexOf(type) : 99);
    return [...byType].sort(([a], [b]) => rank(a) - rank(b));
  }, [members, kind, airports, railway, sets]);
  if (!place) {
    const shown = type ? members.filter((brand) => brand.type === type) : members;
    const loose = shown.filter(({ regions }) => !regions.length).length;
    return (
      <>
        <Head
          title={type ? typeName(type, directory, words) : words.kind[kind.id]}
          mark={
            <Sign>
              <KindIcon kind={kind.id} type={type} />
            </Sign>
          }
          note={[
            shown.length > 0 && words.brands(shown.length),
            airports.length > 0 && words.airports(airports.length),
            stations > 0 && words.stations(stations),
            ...sets.map(({ set, total }) => words.organizations[set.kind](total)),
          ]
            .filter(Boolean)
            .join(' · ')}
          back={type ? { kind: kind.id } : undefined}
          go={go}
        />
        <nav className="chips" aria-label={words.types}>
          {!type &&
            groups.length > 1 &&
            groups.map(([id], index) => (
              <Go key={id} style={turn(index)} to={{ kind: kind.id, type: id }} go={go}>
                <KindIcon kind={kind.id} type={id} />
                {typeName(id, directory, words)}
              </Go>
            ))}
          {loose > 0 && (
            <Go style={turn(type ? 0 : groups.length)} to={{ ...route, place: NOWHERE }} go={go}>
              <GlobeIcon />
              {placeName(NOWHERE, words)}
              <span>{loose}</span>
            </Go>
          )}
        </nav>
      </>
    );
  }
  const size = (id: string, brands: Brand[]) =>
    brands.length +
    (id === AIRPORT ? airports.length : 0) +
    (id === RAILWAY ? stations + travels.length : 0) +
    sets.filter(({ set }) => set.type === id).reduce((sum, { total }) => sum + total, 0);
  /* A few groups with little in them are read at once, and more of them one by one. */
  const apart = groups.length > 1 && groups.reduce((sum, [id, brands]) => sum + size(id, brands), 0) > FEW_ROWS;
  const open = type ?? (apart ? groups[0][0] : undefined);
  const shown = open ? groups.filter(([id]) => id === open) : groups;
  const whole = Boolean(open);
  return (
    <>
      <Head
        title={`${placeName(place, words)} · ${!apart && type ? typeName(type, directory, words) : words.kind[kind.id]}`}
        mark={
          <Sign>
            <KindIcon kind={kind.id} type={apart ? undefined : type} />
          </Sign>
        }
        back={!apart && type ? { place, kind: kind.id } : { place }}
        views={
          apart
            ? groups.map(([id, brands]) => ({
                key: id,
                label: typeName(id, directory, words),
                count: size(id, brands),
                to: { place, kind: kind.id, type: id },
              }))
            : undefined
        }
        view={open}
        wide
        go={go}
      />
      {!shown.length && <None>{words.empty}</None>}
      {shown.map(([id, brands]) => (
        <section key={id}>
          {shown.length > 1 && (
            <h2>
              <KindIcon kind={kind.id} type={id} />
              {typeName(id, directory, words)}
            </h2>
          )}
          <ul className="rows">
            {id === AIRPORT &&
              airports
                .slice(0, whole || airports.length <= FEW + 1 ? undefined : FEW)
                .map((airport) => <AirportRow key={airport.id} airport={airport} go={go} />)}
            {id === AIRPORT && !whole && airports.length > FEW + 1 && (
              <li>
                <Go to={{ place, kind: kind.id, type: AIRPORT }} go={go}>
                  <i aria-hidden>
                    <EllipsisIcon />
                  </i>
                  <b>{words.airports(airports.length)}</b>
                  <ChevronRightIcon />
                </Go>
              </li>
            )}
            {brands.map((brand) => (
              <li key={brand.id}>
                <Go to={{ ...route, id: brand.id }} go={go}>
                  <Mark brand={brand} size={24} />
                  <b>{titleOf(brand, words.tag)}</b>
                  <small>{brand.domains[0]}</small>
                </Go>
              </li>
            ))}
            {sets
              .filter(({ set }) => set.type === id)
              .map(({ set, total }) => (
                <OrganizationRows
                  key={`${set.kind} ${place}`}
                  set={set}
                  total={total}
                  whole={whole}
                  place={place}
                  go={go}
                />
              ))}
            {id === RAILWAY &&
              travels.map((network) => (
                <li key={network.id}>
                  <Go go={go} to={{ network: network.id }}>
                    <i aria-hidden>
                      <ModeIcon mode={network.modes[0]} />
                    </i>
                    <b>{titleOf(network, words.tag)}</b>
                    <small>{words.transport.network}</small>
                    <ChevronRightIcon />
                  </Go>
                </li>
              ))}
            {id === RAILWAY && stations > 0 && (
              <StationRows
                key={place}
                asked={stops}
                total={stations}
                whole={whole}
                place={place}
                directory={directory}
                go={go}
              />
            )}
          </ul>
        </section>
      ))}
    </>
  );
}

export function Fact({
  sign,
  label,
  values,
  href,
  show = (value) => value,
}: {
  sign: ReactNode;
  label: string;
  values: string[];
  href?: (value: string) => string;
  show?: (value: string) => string;
}) {
  const words = useWords();
  if (!values.length) return null;
  return (
    <div>
      <dt>
        {sign}
        {label}
      </dt>
      <dd>
        {values.map((value) => (
          <span key={value}>
            {href ? <a href={href(value)}>{show(value)}</a> : show(value)}
            <CopyButton
              value={value}
              label={words.copy(value)}
              size="sm"
              feedback="none"
              onStateChange={(state) =>
                (state === 'copied' || state === 'failed') &&
                tellCopied(state === 'copied', value.includes('://') ? words.data.link : value, words)
              }
            />
          </span>
        ))}
      </dd>
    </div>
  );
}

export function Profile({
  directory,
  route,
  go,
  brand,
  hotels,
  shops,
  network,
}: Shared & { brand: Brand; hotels: Asked<Stay[]>; shops: Asked<Shop[]>; network?: Routes }) {
  const { place, kind, type } = route;
  const words = useWords();
  const title = titleOf(brand, words.tag);
  const { what, where } = aboutOf(brand, directory, words, place);
  const runs = directory.carriers.filter(
    ({ id, region }) => id === brand.id && (!place || (region ?? NOWHERE) === place),
  );
  const flies = directory.airlines.filter(({ id, region }) => id === brand.id && (!place || region === place));
  const banks = directory.banks.filter(({ id, region }) => id === brand.id && (!place || region === place));
  const phones = (brand.phones ?? []).filter(({ region }) => !place || region === place);
  /** Numbers mean nothing without their country, so a brand in many places lists them by place. */
  const spread = !place && brand.regions.length > 1;
  const sample = (code: string) =>
    (brand.phones ?? []).find(({ region }) => region === code)?.shown ??
    runs.find(({ region }) => region === code)?.plmns[0] ??
    flies.find(({ region }) => region === code)?.iata[0] ??
    banks.find(({ region }) => region === code)?.bics[0];
  const airports = directory.airports.filter((airport) => airport.brand === brand.id);
  const serves = directory.transport.filter(({ operators }) => operators.includes(brand.id));
  const stays = useMemo(() => hotelCounts(directory, brand.id), [directory, brand]);
  const stores = directory.stores[brand.id] ?? {};
  const selling = place ? (stores[place] ?? 0) : Object.values(stores).reduce((sum, total) => sum + total, 0);
  const staying = place ? (stays.get(place) ?? 0) : [...stays.values()].reduce((sum, total) => sum + total, 0);
  const back = kind ? { place, kind, type } : place && brand.regions.length > 1 ? { id: brand.id } : undefined;
  const listed = Boolean(place && (directory.hotels[brand.id]?.[place] || stores[place]));
  const views = viewed({ place, kind, type, id: brand.id }, [
    { key: 'facts', label: words.facts },
    flies.length > 0 && isGuided(directory, { airline: brand.id }) && { key: 'guide', label: words.service },
    directory.fleetBrands.includes(brand.id) && { key: 'fleet', label: words.fleet },
  ]);
  const open = openView(views, route);
  return (
    <>
      <Head
        title={title}
        mark={<Mark brand={brand} size={36} />}
        note={[
          brand.names.en !== title && brand.names.en,
          staying ? words.hotels(staying) : selling ? words.stores(selling) : what,
          where,
        ]
          .filter(Boolean)
          .join(' · ')}
        back={back}
        views={views}
        view={open}
        wide={
          flies.length > 0 ||
          listed ||
          directory.fleetBrands.includes(brand.id) ||
          (spread && brand.regions.length > FEW)
        }
        go={go}
      />
      {open === 'guide' && <Guide directory={directory} go={go} airline={brand.id} />}
      {open === 'fleet' && <FleetLink directory={directory} go={go} brand={brand.id} />}
      {open === 'facts' && (
        <>
          {network && <RouteLink network={network} route={route} go={go} />}
          {serves.length > 0 && (
            <nav className="chips">
              {serves.map((served) => (
                <Go key={served.id} to={{ network: served.id, operator: brand.id }} go={go}>
                  <ModeIcon mode={served.modes[0]} />
                  {titleOf(served, words.tag)}
                </Go>
              ))}
            </nav>
          )}
          <dl className="facts">
            {flies.length > 0 && <AirlineFacts directory={directory} route={route} go={go} />}
            <Fact
              sign={<GlobeIcon />}
              label={words.website}
              values={brand.domains}
              href={(domain) => `https://${domain}`}
            />
            {!spread && (
              <>
                <Fact
                  sign={<PhoneIcon />}
                  label={words.phone}
                  values={[...new Set(phones.map(({ number, international }) => international ?? number))]}
                  href={(number) => `tel:${number}`}
                  show={(number) => phones.find(({ international }) => international === number)?.shown ?? number}
                />
                <Fact sign={<LandmarkIcon />} label={words.swiftCode} values={banks.flatMap(({ bics }) => bics)} />
                <Fact
                  sign={<SimCardIcon />}
                  label={words.networkCode}
                  values={[...new Set(runs.flatMap(({ plmns }) => plmns))]}
                />
                <Fact
                  sign={<NetworkIcon />}
                  label={words.asNumber}
                  values={[...new Set(runs.flatMap(({ asns }) => asns.map((asn) => `AS${asn}`)))]}
                />
              </>
            )}
            <Fact
              sign={<RouterIcon />}
              label={words.addresses}
              values={(brand.networks ?? []).map(({ file }) => `${BASE}${file}`)}
              href={(address) => address.replace(BASE, '/latest/')}
              show={(address) => words.ranges(brand.networks!.find(({ file }) => address.endsWith(file))!.total)}
            />
          </dl>
          {airports.length > 0 && (
            <ul className="rows">
              {airports.map((airport) => (
                <AirportRow key={airport.id} airport={airport} go={go} />
              ))}
            </ul>
          )}
          <GroupBrands directory={directory} route={route} go={go} brand={brand} />
          {place && directory.hotels[brand.id]?.[place] && (
            <HotelList directory={directory} route={route} go={go} brand={brand} asked={hotels} />
          )}
          {place && stores[place] && <StoreList go={go} brand={brand} asked={shops} />}
          {spread && (
            <section>
              <h2>
                <MapPinIcon />
                {words.region}
              </h2>
              <ul className="rows">
                {brand.regions
                  .toSorted((a, b) => (stays.get(b) ?? stores[b] ?? 0) - (stays.get(a) ?? stores[a] ?? 0))
                  .map((code) => (
                    <li key={code}>
                      <Go to={{ place: code, id: brand.id }} go={go}>
                        <i aria-hidden>
                          <Flag place={code} />
                        </i>
                        <b>{placeName(code, words)}</b>
                        <small>
                          {stays.has(code)
                            ? words.hotels(stays.get(code)!)
                            : stores[code]
                              ? words.stores(stores[code])
                              : sample(code)}
                        </small>
                        <ChevronRightIcon />
                      </Go>
                    </li>
                  ))}
              </ul>
            </section>
          )}
        </>
      )}
    </>
  );
}

export function AirportCard({
  directory,
  route,
  go,
  airport,
  network,
  access,
}: Shared & { airport: Airport; network: Routes; access: Asked<AccessFile> }) {
  const words = useWords();
  const { id, region, iata, icao, status, city, position } = airport;
  const brand = directory.brands.find(({ id }) => id === airport.brand);
  const listed = directory.cities.find(({ id }) => id === city.id);
  const title = titleOf(airport, words.tag);
  const local = useClock(airport.timezone, words.tag);
  const place = placeName(region, words);
  const gates = accessOf(access.value, { airport: id });
  const near = networksAt(directory, region);
  const arriving = reaching(directory.transport, id).length > 0;
  const airlines = network.value?.airlines.length ?? 0;
  const views = viewed({ airport: id }, [
    { key: 'facts', label: words.facts },
    airlines > 0 && { key: 'airlines', label: words.data.airlines, count: airlines },
    (arriving || near.length > 0) && { key: 'near', label: words.access },
    isGuided(directory, { airport: id }) && { key: 'guide', label: words.terminals },
    gates.length > 0 && { key: 'gates', label: words.gates, count: gates.length },
  ]);
  const open = openView(views, route);
  return (
    <>
      <Head
        title={title}
        mark={
          brand ? (
            <Mark brand={brand} size={36} />
          ) : (
            <Sign>
              <AirportIcon airport={airport} />
            </Sign>
          )
        }
        note={[
          status && words.transport[status],
          airport.names.en !== title && airport.names.en,
          titleOf(city, words.tag),
          place,
        ]
          .filter((part, index, all) => part && all.indexOf(part) === index)
          .join(' · ')}
        back={{ place: region, kind: TRAVEL.id, type: AIRPORT }}
        views={views}
        view={open}
        wide
        go={go}
      />
      {open === 'facts' && (
        <>
          <RouteLink network={network} route={route} go={go} />
          <dl className="facts">
            <Fact sign={<ClockIcon />} label={words.localTime} values={local ? [local] : []} />
            <Fact sign={<GlobeIcon />} label={words.timezone} values={airport.timezone ? [airport.timezone] : []} />
            {airport.metro && <Fact sign={<GlobeIcon />} label={words.metroCode} values={[airport.metro]} />}
            <Fact
              sign={<BoardingPassIcon />}
              label={words.airportCode}
              values={[iata, icao].filter((code) => code !== undefined)}
            />
            <Fact
              sign={<GlobeIcon />}
              label={words.website}
              values={brand?.domains ?? []}
              href={(domain) => `https://${domain}`}
            />
            <Fact sign={<MapPinIcon />} label={words.position} values={[position.toReversed().join(', ')]} />
          </dl>
          {listed && (
            <ul className="rows">
              <CityRow city={listed} go={go} />
            </ul>
          )}
        </>
      )}
      {open === 'airlines' && <Serving network={network.value!} directory={directory} go={go} />}
      {open === 'near' && (
        <>
          {arriving && (
            <section>
              <h2>{words.transport.reaching}</h2>
              <AirportLines airport={id} networks={directory.transport} go={go} />
            </section>
          )}
          {near.length > 0 && (
            <section>
              <h2>
                {words.transport.near} · {words.transport.straight}
              </h2>
              <Nearby key={id} networks={near} position={position} go={go} />
            </section>
          )}
        </>
      )}
      {open === 'guide' && <Guide directory={directory} go={go} airport={id} />}
      {open === 'gates' && <AccessLinks points={gates} go={go} region={region} />}
    </>
  );
}

/** The time of day in a zone, which moves on with the clock. */
function useClock(timezone: string | undefined, tag: string) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!timezone) return;
    const timer = setTimeout(() => setNow(new Date()), 60_000 - (now.getTime() % 60_000));
    return () => clearTimeout(timer);
  }, [timezone, now]);
  return timezone
    ? new Intl.DateTimeFormat(tag, { timeZone: timezone, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(
        now,
      )
    : undefined;
}

export function CityCard({
  directory,
  go,
  city,
  stops,
  areas,
}: Pick<Shared, 'directory' | 'go'> & { city: City; stops: Asked<Station[]>; areas?: Asked<AreaFile> }) {
  const words = useWords();
  const { region, position, timezone, population } = city;
  const parent = regionOf(city, areas?.value);
  const districts = areas?.value && areasAt(areas.value, city.id);
  const time = useClock(timezone, words.tag);
  const title = titleOf(city, words.tag);
  const airports = directory.airports
    .filter((airport) => airport.city.id === city.id)
    .sort((a, b) => sizeOf(a) - sizeOf(b));
  const stations = stops.value?.filter((station) => station.city === city.id) ?? [];
  const { shown, more } = useMore(stations.length);
  return (
    <>
      <Head
        title={title}
        mark={
          <Sign>
            <MapPinIcon />
          </Sign>
        }
        note={[city.names.en !== title && city.names.en, cityMark(city, directory, words), placeName(region, words)]
          .filter(Boolean)
          .join(' · ')}
        back={{ place: region, area: parent?.id }}
        wide={airports.length + stations.length > FEW}
        go={go}
      />
      {(parent || Boolean(districts?.length)) && (
        <ul className="rows" aria-label={words.areas}>
          {parent && <AreaRow area={parent} go={go} />}
          {districts && districts.length > 0 && (
            <li>
              <Go to={{ place: region, area: 'all', city: city.id }} go={go}>
                <i aria-hidden>
                  <MapIcon />
                </i>
                <b>{words.districts}</b>
                <small>{districts.length}</small>
              </Go>
            </li>
          )}
        </ul>
      )}
      <dl className="facts">
        <Fact sign={<ClockIcon />} label={words.localTime} values={time ? [time] : []} />
        <Fact sign={<UsersIcon />} label={words.population} values={population ? [words.about(population)] : []} />
        <Fact sign={<MapPinIcon />} label={words.position} values={[position.toReversed().join(', ')]} />
      </dl>
      {airports.length + stations.length > 0 && (
        <ul className="rows">
          {airports.map((airport) => (
            <AirportRow key={airport.id} airport={airport} go={go} />
          ))}
          {stations.slice(0, shown).map((station) => (
            <StationRow key={station.id} station={station} go={go} />
          ))}
          {more && <li>{more}</li>}
        </ul>
      )}
    </>
  );
}
