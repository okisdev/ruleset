import { titleOf } from 'atlas-pipeline/languages';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  Map as MapLibre,
  setWorkerUrl,
  type FeatureIdentifier,
  type GeoJSONSource,
  LngLat,
  MercatorCoordinate,
  type LngLatBoundsLike,
  type MapMouseEvent,
  type MapGeoJSONFeature,
} from 'maplibre-gl';
import worker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Airport, Named, PageCity } from 'atlas-pipeline/formats';
import { placeName } from './directory.ts';
import { canPreload } from './loading.ts';
import { registerBasemap, watchBasemap, type MapStatus } from './basemap.ts';
import { flightsOf } from './flights.ts';
import { coveredBy, footNow, useFoot } from './foot.ts';
import { airportsOf, citiesOf, locationsOf, pointKey, type MapPoint, type Viewport } from './points.ts';
import { imageOf, MapChoices, MapSigns, type MapChoice } from './map-signs.tsx';
import type { Area, AreaFile } from '../areas.ts';
import { areasForMap } from './area-map.ts';
import type { Kind } from './kinds.ts';
import { light as pointAt, useLit } from './lit.ts';
import { useWords } from './language.ts';
import type { Route } from './route.ts';
import type { Playback } from './transport/player.tsx';
import land from './places.json';
import { DARK, labelsOf, LIGHT, styleOf } from './style.ts';
import type { Words } from './words/en.ts';

setWorkerUrl(worker);
const tiles = registerBasemap();

const dark = matchMedia('(prefers-color-scheme: dark)');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const narrow = matchMedia('(max-width: 759px)');
const byCode = new Map(land.map((place) => [place.code, place]));
/** The whole world where it fits, and a phone starts on one half of it. */
const world = () =>
  narrow.matches
    ? { center: [70, 26] as [number, number], zoom: 0.9 }
    : { center: [11, 28] as [number, number], zoom: Math.max(0.6, Math.log2(innerWidth / 512)) };
/** The panel takes the bottom of the map. */
const room = () => {
  const bottom = coveredBy(footNow(), window) + 24;
  return narrow.matches ? { top: 64, right: 24, bottom, left: 24 } : { top: 72, right: 72, bottom, left: 72 };
};
const noPadding = { top: 0, right: 0, bottom: 0, left: 0 };

/** MapLibre constrains the destination zoom against the padding at the start of a flight. */
function padMap(map: MapLibre, padding: ReturnType<typeof room>) {
  const { top, bottom, left } = map.getPadding();
  if (padding.bottom === bottom && padding.top === top && padding.left === left) return;
  const center = map.unproject([innerWidth / 2, (innerHeight + padding.top - padding.bottom) / 2]);
  map.setPadding(padding);
  map.setCenter(center);
}

export interface Spot extends Named {
  position: [longitude: number, latitude: number];
  approximate?: boolean;
}

interface WorldMapProps {
  playback?: Playback;
  /** Opens what a vehicle stands for. */
  onVehicle: (part: Route) => void;
  railway?: GeoJSON.FeatureCollection;
  journey?: GeoJSON.FeatureCollection;
  railBounds?: [number, number, number, number];
  onRailLine?: (id: string) => void;
  /** What each place holds, drawn as a number when `counted`. */
  totals: Map<string, number>;
  counted: boolean;
  /** The places to show: the open one, or every home of the open brand. */
  chosen: string[];
  /** The places to color, which a search moves through without moving the map. */
  lit: string[];
  airports?: Airport[];
  legs?: { from: string; to: string }[];
  onStop: (station: string) => void;
  selectedLeg?: string;
  onLeg?: (code: string) => void;
  /** The open point: an airport, a hotel, a city or where an address is. */
  spot: Spot | undefined;
  spotZoom: number;
  onAirport: (airport: Airport) => void;
  areas?: AreaFile;
  area?: string;
  onArea: (area: Area) => void;
  onRegion: (region?: string) => void;
  cities?: PageCity[];
  /** The names in the language of the reader are there, which can come after the places. */
  named?: boolean;
  onCity: (city: PageCity) => void;
  points: MapPoint[];
  onPoint: (point: MapPoint) => void;
  onViewport: (view: Viewport) => void;
  onStatus: (state: MapStatus) => void;
  layers: Kind['layers'];
  onPlace: (code: string | undefined) => void;
}

const shareOf = (total: number, most: number) => Math.sqrt(total / most);

function pointsOf(totals: Map<string, number>, counted: boolean, words: Words): GeoJSON.FeatureCollection {
  const most = Math.max(1, ...totals.values());
  return {
    type: 'FeatureCollection',
    features: land
      .filter(({ code }) => totals.has(code))
      .map(({ code, center, size }) => {
        const total = totals.get(code)!;
        return {
          type: 'Feature',
          properties: {
            code,
            size,
            name: placeName(code, words),
            weight: counted ? total : size,
            count: counted ? total : 0,
            major: size > 2 || (counted ? shareOf(total, most) > 0.3 : total > 100),
            share: shareOf(total, most),
          },
          geometry: { type: 'Point', coordinates: center },
        };
      }),
  };
}

const spotOf = (spot: Spot | undefined, { tag }: Words): GeoJSON.FeatureCollection => ({
  type: 'FeatureCollection',
  features: spot
    ? [
        {
          type: 'Feature',
          properties: { title: titleOf(spot, tag), approximate: Boolean(spot.approximate) },
          geometry: { type: 'Point', coordinates: spot.position },
        },
      ]
    : [],
});

const noAirports: Airport[] = [];
const noCities: PageCity[] = [];

export default function WorldMap({
  playback,
  onVehicle,
  railway,
  journey,
  railBounds,
  onRailLine,
  totals,
  counted,
  airports = noAirports,
  legs,
  onStop,
  selectedLeg,
  onLeg,
  spot: open,
  onAirport,
  areas,
  area,
  onArea,
  onRegion,
  cities = noCities,
  named,
  onCity,
  points,
  onPoint,
  onViewport,
  onStatus,
  spotZoom,
  chosen,
  lit,
  layers,
  onPlace,
}: WorldMapProps) {
  const element = useRef<HTMLDivElement>(null);
  const signs = useRef<HTMLDivElement>(null);
  const [choices, setChoices] = useState<MapChoice[]>([]);
  const [map, setMap] = useState<MapLibre>();
  const [painted, setPainted] = useState(false);
  const [ready, setReady] = useState(0);
  const words = useWords();
  const codes = legs
    ?.map(({ from, to }) => `${from}-${to}`)
    .sort()
    .join(' ');
  const flights = useMemo(() => (codes ? flightsOf(airports, codes.split(' ')) : undefined), [airports, codes]);
  const flying = Boolean(flights);
  const focus = selectedLeg && flights?.routes.has(selectedLeg) ? selectedLeg : '';
  const frame = railBounds ?? flights?.routes.get(focus) ?? flights?.bounds;
  const spot = flying ? undefined : open;
  const pointIndex = useMemo(() => new Map(points.map((point) => [pointKey(point), point])), [points]);
  const selectedArea = areas?.features.find((f) => f.properties.id === area)?.properties;
  const current = {
    onStop,
    areas,
    onArea,
    onRegion,
    totals,
    counted,
    airports,
    flights,
    cities,
    pointIndex,
    words,
    onAirport,
    onLeg,
    onRailLine,
    onVehicle,
    onCity,
    onPoint,
    onViewport,
    onStatus,
    onPlace,
  };
  const latest = useRef(current);
  latest.current = current;

  useEffect(() => {
    const draw = () =>
      styleOf(
        dark.matches ? DARK : LIGHT,
        pointsOf(latest.current.totals, latest.current.counted, latest.current.words),
        latest.current.words,
        still.matches,
        latest.current.flights?.data,
      );
    const created = new MapLibre({
      container: element.current!,
      style: draw(),
      ...world(),
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      maxPitch: 0,
      minZoom: 0.6,
      maxZoom: 16,
      fadeDuration: still.matches ? 0 : 260,
      locale: { 'Map.Title': latest.current.words.map },
    });
    watchBasemap(created, (state) => latest.current.onStatus(state));
    let disposed = false;
    created.setMissingStyleImageResolver(async (id) => {
      const night = dark.matches;
      const image = await imageOf(signs.current, id, night ? DARK : LIGHT).catch(() => undefined);
      if (image && !disposed && night === dark.matches && !created.hasImage(id))
        created.addImage(id, image, { pixelRatio: 2 });
    });
    created.touchZoomRotate.disableRotation();
    const report = () => {
      if (created.isMoving()) return;
      const bounds = created.getBounds();
      const view = {
        west: bounds.getWest(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        north: bounds.getNorth(),
        zoom: created.getZoom(),
      };
      latest.current.onViewport(view);
    };
    created.on('idle', () => {
      const at =
        created.getZoom() >= 3.5 && !latest.current.flights
          ? created.queryRenderedFeatures(created.project(created.getCenter()), { layers: ['territory'] })[0]
          : undefined;
      latest.current.onRegion(at?.properties.code);
    });
    const firstLand = created.on('sourcedata', (event) => {
      if (event.sourceId !== 'ground' || !event.tile || !event.isSourceLoaded) return;
      firstLand.unsubscribe();
      created.once('render', () => setPainted(true));
    });
    created.once('load', () => setPainted(true));
    created.on('load', report);
    created.on('movestart', tiles.cancel);
    created.on('moveend', () => {
      created.once('render', () => {
        if (!created.isMoving()) tiles.land();
      });
    });
    created.on('moveend', report);
    created.on('resize', report);
    created.on('style.load', () => setReady((count) => count + 1));

    let hover: FeatureIdentifier | undefined;
    const light = (code?: string, source = latest.current.flights ? 'flights' : 'ground') => {
      if (hover && (hover.id !== code || hover.source !== source)) {
        created.setFeatureState(hover, { hover: false });
        hover = undefined;
      }
      if (code && !hover) {
        hover = source === 'ground' ? { source, sourceLayer: 'territory', id: code } : { source, id: code };
        created.setFeatureState(hover, { hover: true });
      }
      created.getCanvas().style.cursor = code ? 'pointer' : '';
    };
    const under = ({ point: { x, y } }: MapMouseEvent): string | undefined => {
      if (!created.getLayer('territory')) return;
      const near = created.queryRenderedFeatures(
        [
          [x - 7, y - 7],
          [x + 7, y + 7],
        ],
        { layers: ['place-name', 'place-dot', 'place-spot'] },
      )[0];
      return (near ?? created.queryRenderedFeatures([x, y], { layers: ['territory'] })[0])?.properties.code;
    };
    const codeUnder = ({ point: { x, y } }: MapMouseEvent, ...layers: string[]): string | undefined => {
      if (!created.getLayer(layers[0])) return;
      const r = layers[0] === 'flight' ? 7 : 4;
      return created.queryRenderedFeatures(
        [
          [x - r, y - r],
          [x + r, y + r],
        ],
        { layers },
      )[0]?.properties.code;
    };
    const flightUnder = (event: MapMouseEvent) => {
      const { flights, onLeg } = latest.current;
      const stop = codeUnder(event, 'flight-dot', 'flight-name');
      if (stop && flights?.stops.has(stop)) return stop;
      const code = onLeg && codeUnder(event, 'flight');
      return code && flights?.routes.has(code) ? code : undefined;
    };
    const areaUnder = (event: MapMouseEvent) => {
      const { areas } = latest.current;
      if (!areas || !created.getLayer('district-fill')) return;
      const feature = created.queryRenderedFeatures(event.point, {
        layers: ['district-name', 'district-fill', 'region-name', 'region-fill'],
      })[0];
      if (feature) return areas.features.find((f) => f.properties.id === feature.properties.id)?.properties;
    };
    const objects = () =>
      latest.current.onRailLine
        ? ['point-cluster', 'point', 'point-name', 'urban-name', 'urban-stop', 'tap-volume']
        : ['point-cluster', 'point', 'point-name', 'airport', 'town'];
    function choicesOf(features: MapGeoJSONFeature[]) {
      const { airports, cities, pointIndex, onAirport, onCity, onPoint, words } = latest.current;
      const choices = new Map<string, MapChoice>();
      for (const feature of features) {
        if (feature.geometry.type !== 'Point') continue;
        const { code, cluster_id, point_count } = feature.properties;
        const key = feature.source + ':' + (cluster_id ?? code);
        if (choices.has(key)) continue;
        if (cluster_id !== undefined) {
          const center = feature.geometry.coordinates as [number, number];
          const open = () => {
            const zoom = Math.min(created.getMaxZoom(), Math.floor(created.getZoom()) + 2);
            created.easeTo({
              center,
              zoom,
              padding: room(),
              duration: still.matches ? 0 : 420,
            });
            if (created.isMoving()) tiles.aim(center, zoom, innerWidth, innerHeight, created.getZoom());
          };
          choices.set(key, { key, type: 'cluster', name: point_count.toLocaleString(words.tag), open });
        } else if (feature.source === 'railways' && feature.properties.urban) {
          choices.set(key, {
            key,
            type: 'station',
            name: feature.properties.title,
            open: () => latest.current.onStop(code),
          });
        } else if (feature.source === 'points') {
          const point = pointIndex.get(code);
          if (point)
            choices.set(key, {
              key,
              type: point.type,
              name: titleOf(point, words.tag),
              open: () => onPoint(point),
            });
        } else if (feature.source === 'airports') {
          const airport = airports.find(({ id }) => id === code);
          if (airport)
            choices.set(key, {
              key,
              type: 'airport',
              name: titleOf(airport, words.tag),
              open: () => onAirport(airport),
            });
        } else if (feature.source === 'cities') {
          const city = cities.find((c) => c.id === code);
          if (city) choices.set(key, { key, type: 'city', name: titleOf(city, words.tag), open: () => onCity(city) });
        }
      }
      return [...choices.values()];
    }
    const nearby = ({ point: { x, y } }: MapMouseEvent) =>
      created.getLayer('town')
        ? created.queryRenderedFeatures(
            [
              [x - 7, y - 7],
              [x + 7, y + 7],
            ],
            { layers: objects() },
          )
        : [];
    /** What the pointer is on in an open network, for the rows that are about it. */
    const railUnder = (event: MapMouseEvent): Parameters<typeof pointAt>[0] => {
      if (!created.getLayer('train-position')) return;
      const { x, y } = event.point;
      const [top] = created.queryRenderedFeatures(
        [
          [x - 6, y - 6],
          [x + 6, y + 6],
        ],
        { layers: ['train-position', 'train-label', 'urban-stop', 'urban-name', 'point', 'point-name', 'rail-tracks'] },
      );
      if (!top) return;
      const { code, line, pattern } = top.properties;
      if (line && !code) return { key: `line ${line}`, pattern, map: true };
      const id = top.source === 'points' ? latest.current.pointIndex.get(code)?.id : code;
      return id && { key: `place ${id}`, map: true };
    };
    const keyboard = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || latest.current.flights || !created.getLayer('town')) return;
      event.preventDefault();
      setChoices(choicesOf(created.queryRenderedFeatures({ layers: objects() })));
    };
    created.getCanvas().setAttribute('aria-keyshortcuts', 'Enter');
    created.getCanvas().addEventListener('keydown', keyboard);
    created.on('mousemove', (event) => {
      if (latest.current.flights) {
        const flight = flightUnder(event);
        light(flight);
        if (!flight && nearby(event).length) created.getCanvas().style.cursor = 'pointer';
        return;
      }
      if (latest.current.onRailLine) pointAt(railUnder(event));
      const hit = nearby(event).length > 0;
      const area = !hit && areaUnder(event);
      if (area) return light(area.id, 'areas');
      light(hit ? undefined : under(event));
      if (hit) created.getCanvas().style.cursor = 'pointer';
    });
    created.on('mouseout', () => {
      light();
      pointAt(undefined);
    });
    created.on('movestart', () => {
      light();
      setChoices([]);
    });
    created.on('click', (event) => {
      const rail = latest.current.onRailLine;
      if (rail && created.getLayer('train-position')) {
        const { x, y } = event.point;
        const vehicle = created.queryRenderedFeatures(
          [
            [x - 6, y - 6],
            [x + 6, y + 6],
          ],
          { layers: ['train-position', 'train-label'] },
        )[0];
        if (vehicle) {
          const { open } = vehicle.properties;
          return open && latest.current.onVehicle(JSON.parse(open));
        }
      }
      if (rail && created.getLayer('rail-hub')) {
        const stop = codeUnder(event, 'rail-hub', 'rail-hub-name', 'urban-stop', 'urban-name', 'tap-volume');
        if (stop) return latest.current.onStop(stop);
      }
      if (rail && !nearby(event).some((item) => item.source === 'points')) {
        const { x, y } = event.point;
        const line = created
          .queryRenderedFeatures(
            [
              [x - 6, y - 6],
              [x + 6, y + 6],
            ],
            { layers: ['rail-tracks', 'transit-sketch'] },
          )
          .find((item) => item.properties.line);
        if (line) rail(line.properties.line);
        return;
      }
      const { flights, onLeg, airports, onAirport } = latest.current;
      if (flights) {
        const code = flightUnder(event);
        if (!code) {
          choicesOf(nearby(event))
            .find((choice) => choice.type === 'city')
            ?.open();
          return;
        }
        if (flights.routes.has(code)) return onLeg?.(code);
        const airport = airports.find(({ iata }) => iata === code);
        if (airport) onAirport(airport);
        return;
      }
      const choices = choicesOf(nearby(event));
      if (choices.length > 1) setChoices(choices);
      else if (choices.length === 1) choices[0].open();
      else {
        const area = areaUnder(event);
        if (area) latest.current.onArea(area);
        else latest.current.onPlace(under(event));
      }
    });
    const flip = () => {
      created.setStyle(draw(), { diff: false });
    };
    dark.addEventListener('change', flip);
    setMap(created);
    return () => {
      dark.removeEventListener('change', flip);
      disposed = true;
      created.getCanvas().removeEventListener('keydown', keyboard);
      tiles.cancel();
      created.remove();
    };
  }, []);

  useEffect(() => {
    if (ready) void map?.getSource<GeoJSONSource>('airports')?.setData(airportsOf(airports, words));
  }, [map, ready, airports, named, words]);
  useEffect(() => {
    if (ready) void map?.getSource<GeoJSONSource>('cities')?.setData(citiesOf(cities, words));
  }, [map, ready, cities, named, words]);
  useEffect(() => {
    if (ready) void map!.getSource<GeoJSONSource>('places')?.setData(pointsOf(totals, counted, words));
  }, [map, ready, totals, counted, words]);
  useEffect(() => {
    if (!ready || !map!.getLayer('town')) return;
    map!.getCanvas().setAttribute('aria-label', words.map);
    for (const [layer, property, value] of labelsOf(words)) map!.setLayoutProperty(layer, property, value);
  }, [map, ready, words]);
  /** Two layers take turns, so that one kind fades into the next. */
  const turn = useRef<'a' | 'b'>('a');
  useEffect(() => {
    if (!ready || !map!.getLayer('heat-a')) return;
    const before = turn.current;
    if (counted) {
      turn.current = before === 'a' ? 'b' : 'a';
      const most = Math.max(1, ...totals.values());
      for (const { code } of land)
        map!.setFeatureState(
          { source: 'ground', sourceLayer: 'territory', id: code },
          { [turn.current]: shareOf(totals.get(code) ?? 0, most) },
        );
    }
    map!.setPaintProperty(`heat-${before}`, 'fill-opacity', 0);
    if (counted) map!.setPaintProperty(`heat-${turn.current}`, 'fill-opacity', 1);
  }, [map, ready, totals, counted]);
  useEffect(() => {
    if (!ready) return;
    for (const [layer, group] of [
      ['rail', 'rail'],
      ['airport', 'airport'],
    ] as const)
      if (map!.getLayer(layer))
        map!.setLayoutProperty(layer, 'visibility', !flying && layers?.includes(group) ? 'visible' : 'none');
  }, [map, ready, layers, flying]);
  useEffect(() => {
    if (!ready || !map) return;
    const source = map.getSource<GeoJSONSource>('flights');
    if (!source) return;
    map.setGlobalStateProperty('flying', Boolean(flights));
    void source.setData(flights?.data ?? { type: 'FeatureCollection', features: [] });
  }, [map, ready, flights]);
  useEffect(() => {
    if (ready && map?.getSource('flights')) map.setGlobalStateProperty('leg', focus);
  }, [map, ready, focus]);
  useEffect(() => {
    if (ready) void map!.getSource<GeoJSONSource>('open')?.setData(spotOf(spot, words));
  }, [map, ready, spot, words]);
  useEffect(() => {
    setChoices([]);
    if (ready) void map!.getSource<GeoJSONSource>('points')?.setData(locationsOf(points, words));
  }, [map, ready, points, words]);

  useEffect(() => {
    if (ready) void map?.getSource<GeoJSONSource>('areas')?.setData(areasForMap(areas, words));
  }, [map, ready, areas, words]);
  useEffect(() => {
    if (ready && map?.getSource('areas')) map.setGlobalStateProperty('area', area ?? '');
  }, [map, ready, area]);

  useEffect(() => {
    if (ready)
      void map?.getSource<GeoJSONSource>('railways')?.setData(railway ?? { type: 'FeatureCollection', features: [] });
  }, [ready, map, railway]);
  useEffect(() => {
    if (ready)
      void map?.getSource<GeoJSONSource>('journey')?.setData(journey ?? { type: 'FeatureCollection', features: [] });
  }, [ready, map, journey]);
  useEffect(() => {
    if (!ready || !map) return;
    void map
      .getSource<GeoJSONSource>('vehicles')
      ?.setData(playback?.data ?? { type: 'FeatureCollection', features: [] });
    if (!playback?.focus || map.isMoving()) return;
    const p = map.project(playback.focus);
    if (
      map.getZoom() < 8 ||
      Math.abs(p.x - innerWidth / 2) > innerWidth * 0.12 ||
      Math.abs(p.y - innerHeight * 0.3) > innerHeight * 0.1
    )
      map.easeTo({
        center: playback.focus,
        zoom: Math.max(8, map.getZoom()),
        padding: room(),
        duration: still.matches ? 0 : 350,
      });
  }, [ready, map, playback]);
  const pointed = useLit();
  useEffect(() => {
    if (!ready || !map?.getSource('lit')) return;
    const [kind, id] = pointed?.key.split(' ') ?? [];
    map.setGlobalStateProperty('line', kind === 'line' ? id : '');
    void map.getSource<GeoJSONSource>('lit')!.setData({
      type: 'FeatureCollection',
      features:
        pointed?.at && !pointed.map
          ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: pointed.at } }]
          : [],
    });
  }, [ready, map, pointed]);
  const colored = lit.join(' ');
  useEffect(() => {
    if (!ready || !map!.getSource('places')) return;
    const places = colored.split(' ');
    for (const { code } of land) {
      const on = places.includes(code);
      map!.setFeatureState({ source: 'ground', sourceLayer: 'territory', id: code }, { on });
      map!.setFeatureState({ source: 'places', id: code }, { on });
    }
  }, [map, ready, colored]);
  const key = flying ? '' : chosen.join(' ');
  const at = spot?.position;
  useEffect(() => {
    if (!map) return;
    const motion = { duration: still.matches ? 0 : 900 };
    const fitTo = (bounds: LngLatBoundsLike, maxZoom: number, padding?: ReturnType<typeof room>) => {
      const camera = map.cameraForBounds(bounds, { padding, maxZoom });
      if (!camera) return;
      map.flyTo({ ...camera, ...motion });
      if (!camera.center || !camera.zoom || !map.isMoving()) return;
      const { center, zoom } = camera;
      tiles.aim(LngLat.convert(center).toArray(), zoom, innerWidth, innerHeight, map.getZoom());
      if (!at || zoom < 10 || !canPreload()) return;
      const { x, y } = MercatorCoordinate.fromLngLat(center);
      const size = 512 * 2 ** zoom;
      const dx = innerWidth / (2 * size);
      const dy = innerHeight / (2 * size);
      const nw = new MercatorCoordinate(x - dx, y - dy).toLngLat();
      const se = new MercatorCoordinate(x + dx, y + dy).toLngLat();
      latest.current.onViewport({ west: nw.lng, north: nw.lat, east: se.lng, south: se.lat, zoom });
    };
    if (frame) {
      const fit = () => {
        map.setMinZoom(Math.log2(innerWidth / 512));
        const padding = room();
        if (railBounds) {
          padding.top += 24;
          padding.left = padding.right = Math.min(88, Math.round(innerWidth * 0.18));
        }
        const width = innerWidth - padding.left - padding.right;
        if (!railBounds) padding.bottom = Math.max(padding.bottom, innerHeight - padding.top - width);
        padMap(map, padding);
        fitTo(frame, railBounds ? 14 : 8);
      };
      fit();
      const subscription = map.on('resize', fit);
      return () => subscription.unsubscribe();
    }
    map.setMinZoom(0.6);
    padMap(map, noPadding);
    if (selectedArea && !at) {
      fitTo(selectedArea.frame, 14, room());
      return;
    }
    const frames = at
      ? [[...at, ...at]]
      : key
          .split(' ')
          .flatMap((code) => byCode.get(code) ?? [])
          .map(({ frame }) => frame);
    const west = Math.min(...frames.map(([west]) => west));
    const east = Math.max(...frames.map(([, , east]) => east));
    /* A brand on most continents would show them twice. */
    if (!frames.length || east - west > 270) {
      const start = world();
      if (
        !map.isMoving() &&
        map.getCenter().distanceTo(LngLat.convert(start.center)) < 1 &&
        map.getZoom() === start.zoom
      )
        return;
      return void map.flyTo({ ...start, ...motion, padding: noPadding });
    }
    const bounds: LngLatBoundsLike = [
      west,
      Math.min(...frames.map(([, south]) => south)),
      east,
      Math.max(...frames.map(([, , , north]) => north)),
    ];
    fitTo(bounds, at ? spotZoom : 8, room());
  }, [map, key, at, spotZoom, frame, selectedArea, railBounds]);

  /** What was in the middle of the free part of the map stays there when the panel takes more or less of it. */
  const foot = useFoot();
  const covered = useRef(0);
  const aimed = useRef(false);
  aimed.current = Boolean(spot || frame || key);
  useEffect(() => {
    if (foot.held) return;
    const next = coveredBy(foot, window);
    const more = next - covered.current;
    covered.current = next;
    if (map && more !== next && Math.abs(more) > 1 && !map.isMoving() && aimed.current)
      map.panBy([0, more / 2], { duration: still.matches ? 0 : 280 });
  }, [map, foot]);

  return (
    <>
      <div className="map" data-painted={painted || undefined} ref={element} />
      <div className="map-credit">
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          © OpenStreetMap contributors
        </a>
        {' · '}
        <a href="https://protomaps.com" target="_blank" rel="noreferrer">
          Protomaps
        </a>
        {areas && (
          <>
            {' · '}
            <a href="/areas/NOTICE.txt" target="_blank" rel="noreferrer">
              {words.areas}
            </a>
          </>
        )}
      </div>
      <MapSigns container={signs} />
      {choices.length > 0 && <MapChoices items={choices} close={() => setChoices([])} />}
    </>
  );
}
