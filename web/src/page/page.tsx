import { languageFor, titleOf } from 'atlas-pipeline/languages';
import type { Viewport } from 'atlas-pipeline/formats';
import { IconButton } from '@mokiea/react/button';
import { DatabaseIcon, LanguagesIcon, NetworkIcon, SearchIcon, XIcon } from '@mokiea/react/icon';
import { Kbd, useShortcut } from '@mokiea/react/kbd';
import * as Menu from '@mokiea/react/menu';
import { useEffect, useMemo, useRef, useState } from 'react';
import { readAddress } from '../lookup/address.ts';
import type { Hit } from '../search/hit.ts';
import { isQuery } from '../search/text.ts';
import { Address, locate, readHolder, useAsked } from './address.tsx';
import { hasLanguage, useDirectory } from './data.ts';
import { networksAt, operators, territoryOf } from './directory.ts';
import { Contacts, Files } from './files.tsx';
import { useFound } from './find.ts';
import { Fold } from './fold.tsx';
import { OrganizationCard, readOrganizations } from './organizations.tsx';
import { originNow, PhoneNumber } from './number.tsx';
import { Institution, readInstitution } from './institution.tsx';
import { brandsOf, HotelCard, readHotels } from './hotels.tsx';
import { useKeys } from './keys.ts';
import { AIRPORT, ALL_KINDS, kindOf, ORGANIZATIONS, PUBLIC, RAILWAY, TRAVEL } from './kinds.ts';
import { choose, useWords } from './language.ts';
import { AirportCard, CityCard, Kinds, Listing, Profile } from './panel.tsx';
import { StationCard } from './stations.tsx';
import { airportRoute } from '../search/names.ts';
import { readFlights, stationsAt } from '../search/read.ts';
import { connectionOf, networkOf } from './airways.ts';
import { readAccess } from '../access.ts';
import { useViewportPoints } from '../search/viewport.ts';
import { AccessCard, accessRegion, accessPoints } from './access.tsx';
import { inArea } from './area-map.ts';
import { AreaCard, useAreas } from './areas.tsx';
import { AircraftCard } from './aircraft.tsx';
import { FlightPanel } from './flight-panel.tsx';
import { Failed, Looking, None } from './none.tsx';
import { pointOf, readShops, StoreCard } from './stores.tsx';
import { useQuery } from './query.ts';
import { LIST, placesOf, Results, rowId } from './results.tsx';
import { hrefOf, push, type Route, useRoute, within } from './route.ts';
import { tellFailed } from './tell.ts';
import { LANGUAGES } from './words/index.ts';
import { pointRoute, type MapPoint } from './points.ts';
import type { MapStatus } from './basemap.ts';
import { NearbyLater } from './transport/nearby.tsx';
import { TransportPanel } from './transport/panel.tsx';
import type { Playback } from './transport/player.tsx';
import { useTransport } from './transport/view.ts';
import { World } from './world.tsx';

function Language() {
  const words = useWords();
  const [next, setNext] = useState<string>();
  const change = (tag: string) => {
    setNext(tag);
    choose(tag)
      .catch(() => tellFailed(words))
      .finally(() => setNext((last) => (last === tag ? undefined : last)));
  };
  return (
    <Menu.Root
      label={words.language}
      trigger={({ open, toggle }) => (
        <button
          type="button"
          aria-label={`${words.language}: ${words.self}`}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-busy={Boolean(next)}
          onClick={toggle}
        >
          <LanguagesIcon />
          {words.self}
        </button>
      )}
    >
      <Menu.Content>
        <Menu.RadioGroup value={next ?? words.tag} onValueChange={change}>
          {LANGUAGES.map(({ tag, self }) => (
            <Menu.RadioItem key={tag} value={tag} lang={tag}>
              {self}
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
      </Menu.Content>
    </Menu.Root>
  );
}

function MapNotice({ status, loading, retry }: { status: MapStatus; loading: boolean; retry?: () => void }) {
  const words = useWords();
  const pending = loading || status === 'loading';
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    if (!pending) {
      setDelayed(false);
      return;
    }
    const timer = setTimeout(() => setDelayed(true), 450);
    return () => clearTimeout(timer);
  }, [pending]);
  if (typeof status === 'object' || retry)
    return (
      <button
        className="nearby-retry"
        type="button"
        onClick={() => {
          if (typeof status === 'object') status.retry();
          retry?.();
        }}
      >
        {typeof status === 'object' ? words.tileRetry : words.nearbyRetry}
      </button>
    );
  const message = pending ? delayed && words.mapLoading : status === 'overview' && words.overview;
  return message ? (
    <span className="map-status" role="status">
      {message}
    </span>
  ) : null;
}

export function Page() {
  const words = useWords();
  const route = useRoute();
  const { query, opened, from, depart, change, leave } = useQuery();
  const [active, setActive] = useState(false);
  const { directory, failed } = useDirectory();
  const field = useRef<HTMLInputElement>(null);

  /** A search leaves the map where it was until something is opened. */
  const [under, setUnder] = useState<Route>(route.q ? (from ?? {}) : route);
  if (!route.q && hrefOf(route) !== hrefOf(under)) setUnder(route);
  const here = route.q ? under : route;
  const brand = useMemo(
    () => (here.id ? directory?.brands.find(({ id }) => id === here.id) : undefined),
    [directory, here.id],
  );
  const airport = useMemo(
    () => (here.airport ? directory?.airports.find(({ id }) => id === here.airport) : undefined),
    [directory, here.airport],
  );
  const city = useMemo(
    () => (here.city ? directory?.cities.find(({ id }) => id === here.city) : undefined),
    [directory, here.city],
  );
  const [region, setRegion] = useState<string>();
  const areas = useAreas(here.place ?? airport?.region ?? city?.region ?? region);
  const kind = ALL_KINDS.find(({ id }) => id === here.kind);
  const airline =
    brand && directory?.airlines.some((a) => !a.cargo && a.id === brand.id && (!here.place || a.region === here.place));
  const catalog = useAsked(!here.airframe && !here.model && (airline || airport) ? 'flights' : undefined, readFlights);
  const network = useMemo(
    () =>
      directory && catalog.value
        ? networkOf(directory, catalog.value, {
            airport: airport?.iata,
            id: brand?.id,
            place: here.place,
            flight: here.flight,
          })
        : undefined,
    [directory, catalog.value, airport, brand, here.place, here.flight],
  );
  const routes = { ...catalog, value: network };
  const travel = !here.area && Boolean(here.station || city || airport);
  const stationRegion = airport?.region ?? city?.region ?? here.place;
  const stops = useAsked(
    stationRegion &&
      directory?.stations[stationRegion] &&
      (travel || (kind === TRAVEL && !brand && (!here.type || here.type === RAILWAY)))
      ? stationRegion
      : undefined,
    stationsAt,
  );
  const station = here.station ? stops.value?.find(({ id }) => id === here.station) : undefined;
  const ip = here.ip && readAddress(here.ip)?.ip;
  const bic = here.bic && /^[A-Z\d]{4}[A-Z]{2}[A-Z\d]{2}$/.test(here.bic) ? here.bic : undefined;
  const number = here.number && /^[1-9]\d{2,14}$/.test(here.number) ? here.number : undefined;
  const origin = useAsked(number, originNow);
  const holder = useAsked(ip, readHolder);
  const institution = useAsked(bic, readInstitution);
  const hotels = useAsked((directory && brand && brandsOf(directory, brand.id).join(' ')) || undefined, readHotels);
  const hotel = here.hotel ? hotels.value?.find(({ id }) => id === here.hotel) : undefined;
  const shops = useAsked(
    brand && here.place && directory?.stores[brand.id]?.[here.place] ? `${brand.id} ${here.place}` : undefined,
    readShops,
  );
  const shop = here.store ? shops.value?.find(({ id }) => id === here.store) : undefined;
  /** The universities or hospitals that the reader asked for alone, or one of them. */
  const set = ORGANIZATIONS.find(({ part, type }) =>
    ORGANIZATIONS.some((other) => here[other.part]) ? here[part] : kind === PUBLIC && here.type === type && !brand,
  );
  const member = set && here[set.part];
  const organizations = useAsked(
    set && here.place && directory?.organizations[set.kind][here.place] ? `${set.kind} ${here.place}` : undefined,
    readOrganizations,
  );
  const organization = member ? organizations.value?.find(({ id }) => id === member) : undefined;
  const points = useMemo<MapPoint[]>(() => {
    if (shops.value) return shops.value.map((entry) => ({ ...pointOf(entry), type: 'store' }));
    if (hotels.value) return hotels.value.map((entry) => ({ ...entry, type: 'hotel' }));
    if (organizations.value && set) return organizations.value.map((entry) => ({ ...entry, type: set.part }));
    return stops.value ?? [];
  }, [shops.value, hotels.value, organizations.value, set, stops.value]);
  const legs = airport && !here.leg && !here.flight ? undefined : network?.legs;
  const [mapStatus, setMapStatus] = useState<MapStatus>('loading');
  const [viewport, setViewport] = useState<Viewport>();
  const [playback, display] = useState<Playback>();
  const transport = useTransport(here, viewport);
  const start = from && transport.net?.place(from.stop);
  const found = useFound(directory, query, here.network, transport.net, start && from);
  const visible =
    transport.active || legs?.length || here.area === 'all' || here.model || here.airframe || here.data
      ? undefined
      : viewport;
  const district = areas.value?.features.find(
    (f) => f.properties.id === here.area && f.properties.level === 'district',
  );
  const districtView = useMemo(() => {
    if (!district) return;
    const [west, south, east, north] = district.properties.frame;
    return { west, south, east, north, zoom: 12 };
  }, [district]);
  const nearby = useViewportPoints(districtView ?? visible, directory, here);
  const local = useMemo(
    () => district && nearby.points?.filter((p) => inArea(district, p.position)),
    [district, nearby.points],
  );
  const accessPlace = accessRegion(here, visible);
  const access = useAsked(accessPlace, readAccess);
  const entry = here.access ? access.value?.points.find((p) => p.id === here.access) : undefined;
  const drawn = useMemo(() => {
    const extra = accessPoints(accessPlace, access.value, visible);
    const rows = local ?? nearby.points ?? points;
    return extra.length
      ? [...rows, ...extra.filter((p) => p.id !== here.access && (!district || inArea(district, p.position)))]
      : rows;
  }, [local, nearby.points, points, accessPlace, access.value, visible, here.access, district]);
  const located = ip ? holder.value : undefined;
  const spot = useMemo(() => {
    if (entry) return entry;
    const issued = number && origin.value?.place?.city;
    if (issued || organization?.near) {
      const anchor = directory?.cities.find(({ id }) => id === (issued || organization?.city));
      return anchor && { ...anchor, approximate: true };
    }
    if (!located || !directory) return hotel ?? (shop && pointOf(shop)) ?? organization ?? airport ?? station ?? city;
    const { place, city: near } = locate(located, directory);
    if (!place) return;
    return { names: near?.names ?? { en: place.name }, position: place.position, approximate: true };
  }, [directory, hotel, shop, organization, airport, station, city, located, number, origin.value, entry]);

  useShortcut('/', (event) => {
    event.preventDefault();
    field.current?.select();
  });
  /* The directory is a new one whenever names join, and its airports are not. A new list would move the map. */
  const airports = directory?.airports;
  const served = useMemo(() => airports?.filter(({ status }) => !status), [airports]);
  const totals = useMemo(() => {
    const counts = new Map<string, number>();
    if (!directory) return counts;
    const count = (code: string) => counts.set(code, (counts.get(code) ?? 0) + 1);
    const runs = operators(directory);
    for (const member of directory.brands) {
      if (runs.has(member.id)) continue;
      if (kind && (kindOf(member) !== kind || (here.type && member.type !== here.type))) continue;
      member.regions.forEach(count);
    }
    if (kind === TRAVEL && (!here.type || here.type === AIRPORT))
      for (const { region, status } of directory.airports) if (!status) count(region);
    if (kind === TRAVEL && (!here.type || here.type === RAILWAY))
      for (const [region, total] of Object.entries(directory.stations))
        counts.set(region, (counts.get(region) ?? 0) + total);
    for (const { kind: name, type } of ORGANIZATIONS)
      if (kind === PUBLIC && (!here.type || here.type === type))
        for (const [region, total] of Object.entries(directory.organizations[name]))
          counts.set(region, (counts.get(region) ?? 0) + total);
    return counts;
  }, [directory, kind, here.type]);

  /** The row that the reader moved to, which stays while hits join the same text. */
  const [moved, setMoved] = useState<{ text: string; key: string }>();
  const hits = found?.hits ?? [];
  const wanted = moved?.text === found?.text ? moved?.key : opened;
  const current = Math.max(
    0,
    hits.findIndex(({ key }) => key === wanted),
  );
  const moveTo = (index: number) => setMoved({ text: found!.text, key: hits[index].key });

  const visit = (next: Route) => {
    leave(next);
    field.current?.blur();
  };
  const open = (hit: Hit, inNewTab = false) => {
    if (inNewTab) return void window.open(hrefOf(hit.to), '_blank', 'noopener');
    leave(hit.to, hit.key);
    field.current?.blur();
  };
  /** An Enter that came before the answer to its text waits for it. A row that the reader moved to is meant as it is. */
  const [entered, setEntered] = useState<{ text: string; inNewTab: boolean }>();
  const ready = found?.text === query && !found.pending;
  const enter = (inNewTab: boolean) => {
    if (!ready && moved?.text !== query) setEntered({ text: query, inNewTab });
    else if (hits.length) open(hits[current], inNewTab);
  };
  const openNow = useRef(enter);
  openNow.current = enter;
  useEffect(() => {
    if (!entered || (entered.text === query && !ready)) return;
    setEntered(undefined);
    if (entered.text === query) openNow.current(entered.inNewTab);
  }, [entered, query, ready]);
  const stepBack = () => {
    if (query) return change('');
    if (from) return depart(undefined);
    const back = document.querySelector<HTMLElement>('.card:not([data-gone]) [data-back]');
    if (back) return back.click();
    if (hrefOf(route) !== hrefOf({})) push({});
    (document.activeElement as HTMLElement | null)?.blur();
  };
  useKeys(
    field,
    isQuery(query)
      ? {
          move: (step) => hits.length && moveTo((current + step + hits.length) % hits.length),
          open: enter,
        }
      : undefined,
    stepBack,
  );

  const shared = { directory: directory!, route: here, go: visit };
  const content = failed ? (
    <Failed action={words.reload} onAction={() => location.reload()} />
  ) : !directory ? (
    query.trim() ? (
      <Looking />
    ) : undefined
  ) : found ? (
    hits.length ? (
      <Results directory={directory} hits={hits} current={current} onCurrent={moveTo} onOpen={open} />
    ) : found.state === 'failed' ? (
      <Failed action={words.retry} onAction={found.retry} />
    ) : found.state === 'looking' ? (
      <Looking />
    ) : found.state === 'wide' ? (
      <None sign={<NetworkIcon />}>{words.wide}</None>
    ) : (
      <None>{words.missing}</None>
    )
  ) : transport.active ? (
    <TransportPanel
      {...shared}
      view={transport}
      viewport={viewport}
      display={display}
      onDepart={(stop) => {
        depart(within(here, { stop }));
        field.current?.focus();
      }}
    />
  ) : here.access && here.place ? (
    <AccessCard {...shared} asked={access} point={entry} />
  ) : here.model || here.airframe ? (
    <AircraftCard {...shared} />
  ) : here.data ? (
    here.data === 'contacts' ? (
      <Contacts {...shared} />
    ) : (
      <Files {...shared} />
    )
  ) : ip ? (
    <Address {...shared} ip={ip} asked={holder} />
  ) : number ? (
    <PhoneNumber {...shared} number={number} asked={origin} />
  ) : bic ? (
    <Institution {...shared} bic={bic} asked={institution} />
  ) : set && member && here.place ? (
    <OrganizationCard {...shared} set={set} id={member} place={here.place} asked={organizations} />
  ) : (airport || airline) && (here.leg || here.flight) ? (
    <FlightPanel {...shared} airport={airport} brand={brand} asked={routes} />
  ) : airport ? (
    <AirportCard {...shared} airport={airport} network={routes} access={access} />
  ) : here.station && here.place ? (
    <StationCard {...shared} id={here.station} place={here.place} asked={stops} access={access} />
  ) : here.area && here.place ? (
    <AreaCard {...shared} areas={areas} points={local} />
  ) : city ? (
    <CityCard {...shared} areas={areas} city={city} stops={stops} />
  ) : brand && hotel ? (
    <HotelCard {...shared} brand={brand} hotel={hotel} />
  ) : brand && shop ? (
    <StoreCard {...shared} brand={brand} shop={shop} />
  ) : brand ? (
    <Profile {...shared} brand={brand} hotels={hotels} shops={shops} network={airline ? routes : undefined} />
  ) : kind ? (
    <Listing {...shared} kind={kind} stops={stops} />
  ) : (
    (here.place || active) && <Kinds {...shared} />
  );
  const steps = [
    here.network,
    here.stop,
    here.to,
    here.operator,
    here.line ?? here.pattern,
    here.trip,
    here.spot,
    here.place,
    here.area,
    here.access,
    here.kind,
    here.place ? undefined : here.type,
    here.id,
    here.airport,
    here.model,
    here.airframe,
    here.flight,
    here.leg,
    here.city,
    here.station,
    hotel?.id,
    shop?.id,
    member,
    ip,
    number,
    bic,
    here.data,
    here.airport || here.city || here.station || here.data === 'contacts' ? 'deeper' : undefined,
  ];
  const part = [here.layer, here.pattern, here.type].join(' ');
  const searching = Boolean(directory ? found : query.trim());
  const view = !content ? undefined : searching ? 'search' : `at ${steps.join(' ')}`;
  const networks = networksAt(directory ?? { transport: [] }, airport?.region ?? station?.region ?? here.place);
  const chosen = here.network
    ? (directory?.transport.find(({ id }) => id === here.network)?.regions ?? [])
    : here.place
      ? [here.place]
      : airport
        ? [airport.region]
        : ip
          ? holder.value?.country
            ? [holder.value.country]
            : []
          : number
            ? [origin.value?.region ?? (directory && territoryOf(number, directory))].filter(
                (code) => code !== undefined,
              )
            : bic
              ? [bic.slice(4, 6).toLowerCase()]
              : (brand?.regions ?? []);
  return (
    <main>
      <World
        totals={totals}
        counted={Boolean(kind) && !brand && !here.place}
        airports={served}
        legs={legs}
        onStop={(id) => visit(transport.active ? within(here, { stop: id }) : { station: id, place: id.split('-')[0] })}
        selectedLeg={connectionOf(network, here.leg)?.code}
        onLeg={(leg) => visit({ ...here, leg, day: undefined })}
        playback={transport.active ? (playback ?? transport.vehicles) : undefined}
        onVehicle={(part) => visit(within(here, part))}
        railway={transport.tracks}
        journey={transport.trip}
        railBounds={transport.bounds}
        onRailLine={transport.active ? (id) => visit(within(here, { line: id })) : undefined}
        spot={transport.active ? transport.focus : spot}
        spotZoom={
          transport.active
            ? transport.focusZoom
            : entry
              ? 16
              : airport
                ? 12
                : station
                  ? 14
                  : hotel || shop || (organization && !organization.near)
                    ? 15
                    : city
                      ? 10
                      : 8
        }
        areas={areas.value}
        area={here.area}
        onRegion={setRegion}
        onArea={({ region, id }) => visit({ place: region, area: id })}
        cities={directory?.cities}
        named={hasLanguage(languageFor(words.tag))}
        onCity={({ region, id }) => visit({ place: region, city: id })}
        points={transport.active ? transport.pins : drawn}
        onViewport={(next) =>
          setViewport((prev) =>
            prev &&
            prev.zoom === next.zoom &&
            Math.abs(prev.west - next.west) < 1e-7 &&
            Math.abs(prev.east - next.east) < 1e-7 &&
            Math.abs(prev.south - next.south) < 1e-7 &&
            Math.abs(prev.north - next.north) < 1e-7
              ? prev
              : next,
          )
        }
        onStatus={setMapStatus}
        onPoint={(point) =>
          visit(
            !transport.active
              ? pointRoute(point)
              : point.type === 'entrance'
                ? { ...here, exit: point.id }
                : within(here, pointRoute(point)),
          )
        }
        onAirport={(chosen) => visit(airportRoute(chosen))}
        chosen={chosen}
        lit={hits.length ? placesOf(hits[current], directory!) : chosen}
        layers={travel ? TRAVEL.layers : kind?.layers}
        onPlace={(code) => visit(code || here.place ? { place: code, kind: here.kind, type: here.type } : {})}
      >
        <MapNotice
          status={mapStatus}
          loading={(!directory && !failed) || nearby.pending || !!(accessPlace && !access.value && !access.failed)}
          retry={
            transport.failed || nearby.failed || (access.failed && !here.access) || (areas.failed && !here.area)
              ? () => {
                  transport.failed?.retry();
                  if (nearby.failed) nearby.retry();
                  if (areas.failed) areas.retry();
                  if (access.failed) access.retry();
                }
              : undefined
          }
        />
      </World>
      <header className="top">
        <strong>
          <img src="/atlas.svg" width="20" height="20" alt="" />
          atlas
        </strong>
        {directory && (
          <button type="button" onClick={() => visit({ data: 'files' })}>
            <DatabaseIcon />
            {words.data.title}
          </button>
        )}
        <a href="https://github.com/okisdev/atlas">
          <span className="github" aria-hidden />
          GitHub
        </a>
        <Language />
      </header>
      <div
        className="bar"
        onFocus={() => setActive(true)}
        onBlur={(event) => event.currentTarget.contains(event.relatedTarget) || setActive(false)}
      >
        {/* Pressing inside the card keeps the field focused, or the card would close under the pointer. */}
        <Fold
          view={view}
          part={part}
          steady={searching}
          depth={searching ? 9 : steps.filter(Boolean).length}
          onMouseDown={(event) => active && event.preventDefault()}
        >
          {content}
          {!searching &&
            !transport.active &&
            (hotel || shop || organization) &&
            !here.leg &&
            spot &&
            !('approximate' in spot && spot.approximate) && (
              <NearbyLater key={spot.position.join()} networks={networks} position={spot.position} go={visit} />
            )}
        </Fold>
        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            if (isQuery(query)) enter(false);
          }}
        >
          <SearchIcon />
          {start && (
            <button
              type="button"
              className="origin"
              aria-label={words.transport.notFrom(titleOf(start, words.tag))}
              onClick={() => {
                depart(undefined);
                field.current?.focus();
              }}
            >
              {titleOf(start, words.tag)} →
            </button>
          )}
          <input
            ref={field}
            type="text"
            value={query}
            aria-label={words.search}
            placeholder={
              start
                ? words.transport.toFrom(titleOf(start, words.tag))
                : transport.active
                  ? words.transport.search
                  : words.hint
            }
            onChange={(event) => change(event.target.value)}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={hits.length > 0}
            aria-controls={hits.length ? LIST : undefined}
            aria-activedescendant={hits.length ? rowId(current) : undefined}
            data-1p-ignore
            data-lpignore="true"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
          />
          {query ? (
            <IconButton
              label={words.clear}
              size="sm"
              icon={<XIcon />}
              onClick={() => {
                change('');
                field.current?.focus();
              }}
            />
          ) : (
            <Kbd keys="/" size="sm" />
          )}
        </form>
      </div>
    </main>
  );
}
