import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import { edition, firstZoom, lastZoom } from '../tiles.ts';
import { localLayers, localName } from './basemap.ts';
import { networkLayers, ofLine } from './transport/layers.ts';
import { areaLayers } from './area-map.ts';
import type { Words } from './words/en.ts';

export interface Palette {
  water: string;
  coast: string;
  land: string;
  line: string;
  ink: string;
  quiet: string;
  accent: string;
  /** How full a territory is, from a few to the most. */
  few: string;
  most: string;
}
export const LIGHT: Palette = {
  water: '#e9ecef',
  coast: '#c6deec',
  land: '#fdfdfd',
  line: '#ccd0d5',
  ink: '#1c1c1e',
  quiet: '#7a7d82',
  accent: '#1d4ed8',
  few: '#e6edfc',
  most: '#8fb1f4',
};
export const DARK: Palette = {
  water: '#101012',
  coast: '#142b40',
  land: '#1f1f22',
  line: '#46464a',
  ink: '#ececee',
  quiet: '#98989e',
  accent: '#7aa7ff',
  few: '#262d3d',
  most: '#3f63ad',
};

const ground = { source: 'ground' };
const wide = (...stops: (number | ExpressionSpecification)[]): ExpressionSpecification =>
  ['interpolate', ['exponential', 1.5], ['zoom'], ...stops] as unknown as ExpressionSpecification;
const state = (name: string): ExpressionSpecification => ['boolean', ['feature-state', name], false];

/** What the language changes on the map. */
export function labelsOf({ field, stack }: Words): [layer: string, property: 'text-field' | 'text-font', value: any][] {
  const name = ['coalesce', ['get', field], ['get', 'name']];
  return [
    ['region-name', 'text-field', name],
    ['district-name', 'text-field', name],
    ['region-name', 'text-font', stack],
    ['district-name', 'text-font', stack],
    ['town', 'text-field', name],
    ['street-name', 'text-field', localName({ field })],
    ['street-name', 'text-font', stack],
    ['neighbourhood', 'text-field', localName({ field })],
    ['neighbourhood', 'text-font', stack],
    ['train-label', 'text-font', stack],
    ['train-direction', 'text-font', stack],
    ['urban-name', 'text-field', name],
    ['urban-name', 'text-font', stack],
    ['rail-hub-name', 'text-field', name],
    ['rail-hub-name', 'text-font', stack],
    ['rail-call-name', 'text-field', name],
    ['rail-call-name', 'text-font', stack],
    ['point-name', 'text-field', name],
    ['point-name', 'text-font', stack],
    ['point-cluster', 'text-font', stack],
    [
      'airport',
      'text-field',
      [
        'step',
        ['zoom'],
        ['coalesce', ['get', 'iata'], name],
        6,
        [
          'case',
          ['has', 'iata'],
          ['format', ['get', 'iata'], {}, '\n', {}, name, { 'font-scale': 0.85 }],
          ['format', name, { 'font-scale': 0.85 }],
        ],
      ],
    ],
    ['airport-open', 'text-field', name],
    ['town', 'text-font', stack],
    ['airport', 'text-font', stack],
    ['airport-open', 'text-font', stack],
    ['place-name', 'text-font', stack],
    ['flight-name', 'text-font', stack],
  ];
}

/**
 * The base map comes from `ground.mjs`: land, lakes and borders, then provinces, towns and railways as they fit. The airports are those of the directory.
 * Railways and airports stay hidden until a kind asks for them.
 */
export function styleOf(
  palette: Palette,
  places: GeoJSON.GeoJSON,
  words: Words,
  still: boolean,
  flights?: GeoJSON.FeatureCollection,
): StyleSpecification {
  const label = (layer: string) =>
    Object.fromEntries(
      labelsOf(words)
        .filter(([id]) => id === layer)
        .map(([, property, value]) => [property, value]),
    );
  const halo = { 'text-halo-color': palette.land, 'text-halo-width': 1.5 };
  const counted: ExpressionSpecification = ['>', ['get', 'count'], 0];
  const leg: ExpressionSpecification = ['string', ['global-state', 'leg']];
  const selected: ExpressionSpecification = ['in', ['get', 'code'], leg];
  const bright: ExpressionSpecification = ['any', selected, state('hover')];
  const endpoint: ExpressionSpecification = ['==', ['geometry-type'], 'Point'];
  const water: ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], 5, palette.water, 9, palette.coast];
  const rail = networkLayers(palette === DARK, words);
  const layers: LayerSpecification[] = [
    { id: 'water', type: 'background', paint: { 'background-color': water } },
    {
      ...ground,
      id: 'land',
      type: 'fill',
      'source-layer': 'territory',
      paint: { 'fill-color': palette.land, 'fill-antialias': false },
    },
    ...(['a', 'b'] as const).map((turn): LayerSpecification => ({
      ...ground,
      id: `heat-${turn}`,
      type: 'fill',
      'source-layer': 'territory',
      paint: {
        'fill-color': [
          'interpolate',
          ['linear'],
          ['coalesce', ['feature-state', turn], 0],
          0,
          palette.land,
          0.01,
          palette.few,
          1,
          palette.most,
        ],
        'fill-opacity': 0,
        'fill-opacity-transition': { duration: still ? 0 : 420, delay: 0 },
        'fill-antialias': false,
      },
    })),
    {
      ...ground,
      id: 'territory',
      type: 'fill',
      'source-layer': 'territory',
      paint: {
        'fill-color': palette.accent,
        'fill-opacity': ['case', state('on'), 0.12, state('hover'), 0.06, 0],
        'fill-antialias': false,
      },
    },
    { ...ground, id: 'lake', type: 'fill', 'source-layer': 'lake', paint: { 'fill-color': water } },
    {
      ...ground,
      id: 'province',
      type: 'line',
      'source-layer': 'province',
      minzoom: 3.5,
      paint: { 'line-color': palette.line, 'line-width': 0.5, 'line-opacity': 0.7 },
    },
    {
      ...ground,
      id: 'border',
      type: 'line',
      'source-layer': 'border',
      paint: { 'line-color': palette.line, 'line-width': wide(1, 0.6, 6, 1.4) },
    },
    {
      ...ground,
      id: 'rail',
      type: 'line',
      'source-layer': 'rail',
      maxzoom: 10,
      minzoom: 3,
      layout: { visibility: 'none' },
      paint: { 'line-color': palette.accent, 'line-opacity': 0.55, 'line-width': wide(3, 0.5, 8, 1.6) },
    },
    ...localLayers(palette, words, water),
    {
      id: 'place-spot',
      type: 'circle',
      source: 'places',
      filter: ['all', counted, ['<', ['get', 'size'], 0.5]],
      paint: {
        'circle-color': palette.accent,
        'circle-opacity': 0.75,
        'circle-radius': [
          'interpolate',
          ['linear'],
          ['zoom'],
          1,
          ['+', 1.25, ['*', 3.5, ['get', 'share']]],
          6,
          ['+', 3, ['*', 6, ['get', 'share']]],
        ],
      },
    },
    {
      id: 'place-dot',
      type: 'circle',
      source: 'places',
      minzoom: 3,
      maxzoom: 7,
      filter: ['all', ['!', counted], ['<', ['get', 'size'], 0.5]],
      paint: {
        'circle-color': ['case', state('on'), palette.accent, palette.quiet],
        'circle-radius': ['case', state('on'), 4, 1.75],
      },
    },
    ...rail.filter((l) => 'source' in l && l.source === 'railways'),
    ...areaLayers(palette, words),
    {
      id: 'town',
      type: 'symbol',
      source: 'cities',
      filter: [
        'step',
        ['zoom'],
        ['>=', ['get', 'population'], 500_000],
        5,
        ['>=', ['get', 'population'], 100_000],
        6,
        ['>=', ['get', 'population'], 25_000],
        7,
        true,
      ],
      minzoom: 4,
      layout: {
        ...label('town'),
        'text-size': wide(4, 11.5, 10, 14),
        'symbol-sort-key': ['-', 0, ['get', 'population']],
        'text-padding': 10,
      },
      paint: { 'text-color': palette.quiet, ...halo },
    },
    {
      id: 'airport',
      type: 'symbol',
      source: 'airports',
      minzoom: 3,
      filter: [
        'step',
        ['zoom'],
        ['==', ['get', 'rank'], 0],
        4.5,
        ['<=', ['get', 'rank'], 1],
        5.5,
        ['<=', ['get', 'rank'], 2],
        7,
        true,
      ],
      layout: {
        visibility: 'none',
        ...label('airport'),
        'text-size': 12,
        'symbol-sort-key': ['get', 'rank'],
        'icon-image': 'airport',
        'icon-size': wide(3, 0.7, 9, 1),
        'text-anchor': 'top',
        'text-offset': [0, 1.1],
        'text-optional': true,
      },
      paint: { 'text-color': palette.accent, ...halo },
    },
    {
      id: 'place-name',
      type: 'symbol',
      source: 'places',
      maxzoom: 7,
      filter: ['step', ['zoom'], ['get', 'major'], 3, true],
      layout: {
        'text-field': [
          'case',
          counted,
          [
            'format',
            ['get', 'name'],
            {},
            '\n',
            {},
            ['to-string', ['get', 'count']],
            { 'font-scale': 0.95, 'text-color': palette.accent },
          ],
          ['get', 'name'],
        ],
        ...label('place-name'),
        'text-size': ['interpolate', ['linear'], ['zoom'], 1, 11, 5, 14],
        'text-padding': 4,
        'text-variable-anchor-offset': [
          'case',
          ['>=', ['get', 'size'], 0.5],
          ['literal', ['center', [0, 0]]],
          ['literal', ['top', [0, 0.6], 'bottom', [0, -0.6], 'left', [0.7, 0], 'right', [-0.7, 0]]],
        ],
        'symbol-sort-key': ['-', 0, ['get', 'weight']],
      },
      paint: { 'text-color': palette.ink, ...halo },
    },
    {
      id: 'point',
      type: 'circle',
      source: 'points',
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-color': palette.accent,
        'circle-radius': wide(1, 2, 9, 3.5, 12, 5),
        'circle-stroke-color': palette.land,
        'circle-stroke-width': 1.5,
      },
    },
    {
      id: 'point-name',
      type: 'symbol',
      source: 'points',
      minzoom: 10,
      filter: ['!', ['has', 'point_count']],
      layout: {
        ...label('point-name'),
        'icon-image': ['get', 'type'],
        'icon-size': wide(10, 0.75, 13, 1),
        'text-size': 12,
        'text-anchor': 'top',
        'text-offset': [0, 1.1],
        'text-max-width': 11,
        'text-optional': true,
        'symbol-sort-key': ['case', ['==', ['get', 'type'], 'railway'], 0, 1],
      },
      paint: { 'text-color': palette.ink, ...halo },
    },
    {
      id: 'point-cluster',
      type: 'symbol',
      source: 'points',
      filter: ['has', 'point_count'],
      layout: {
        ...label('point-cluster'),
        'icon-image': 'cluster',
        'icon-size': ['step', ['get', 'point_count'], 0.6, 10, 0.7, 100, 0.85, 1000, 1],
        'icon-allow-overlap': true,
        'text-field': ['get', 'point_count_abbreviated'],
        'text-size': 11.5,
        'text-allow-overlap': true,
      },
      paint: { 'text-color': palette.land },
    },
    {
      id: 'airport-dot',
      type: 'circle',
      source: 'open',
      filter: ['==', ['get', 'approximate'], false],
      paint: {
        'circle-color': palette.accent,
        'circle-radius': 5,
        'circle-stroke-color': palette.land,
        'circle-stroke-width': 2,
      },
    },
    {
      id: 'airport-open',
      type: 'symbol',
      source: 'open',
      layout: {
        ...label('airport-open'),
        'text-size': 13,
        'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
        'text-radial-offset': 1.05,
        'text-padding': 5,
      },
      paint: { 'text-color': palette.ink, ...halo },
    },
    {
      id: 'flight',
      type: 'line',
      source: 'flights',
      filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['case', selected, 1, 0] },
      paint: {
        'line-color': palette.accent,
        'line-width': ['case', bright, 3, 1.6],
        'line-opacity': ['case', bright, 1, ['==', leg, ''], 0.56, 0.2],
      },
    },
    {
      id: 'flight-dot',
      type: 'circle',
      source: 'flights',
      filter: endpoint,
      paint: {
        'circle-color': ['case', bright, palette.accent, palette.land],
        'circle-radius': ['case', bright, 5, ['>', ['get', 'count'], 1], 4, 3],
        'circle-stroke-color': ['case', bright, palette.land, palette.accent],
        'circle-stroke-width': 1.75,
      },
    },
    {
      id: 'flight-name',
      type: 'symbol',
      source: 'flights',
      filter: endpoint,
      layout: {
        ...label('flight-name'),
        'text-field': ['get', 'code'],
        'text-size': ['case', selected, 14, 12],
        'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
        'text-radial-offset': 0.75,
        'text-padding': 4,
        'symbol-sort-key': ['case', selected, -1, ['/', 1, ['get', 'count']]],
      },
      paint: { 'text-color': ['case', bright, palette.accent, palette.ink], ...halo },
    },
    ...rail.filter((l) => 'source' in l && l.source === 'journey'),
    {
      id: 'lit',
      type: 'circle',
      source: 'lit',
      paint: {
        'circle-color': palette.accent,
        'circle-opacity': 0.18,
        'circle-radius': 15,
        'circle-stroke-color': palette.accent,
        'circle-stroke-width': 2,
      },
    },
    {
      id: 'train-position',
      type: 'circle',
      source: 'vehicles',
      paint: {
        'circle-opacity': ofLine(1, 0.25),
        'circle-stroke-opacity': ofLine(1, 0.25),
        'circle-color': palette === DARK ? '#ffa266' : '#c64420',
        'circle-stroke-color': palette.land,
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 3, ['case', ['get', 'solo'], 1.4, 0.25], 7, 1.4],
        'circle-radius': [
          'interpolate',
          ['linear'],
          ['zoom'],
          3,
          ['case', ['get', 'solo'], 4, 1.1],
          6,
          ['case', ['get', 'solo'], 5, 2.8],
          8,
          6,
          14,
          8,
        ],
      },
    },
    {
      id: 'train-direction',
      type: 'symbol',
      source: 'vehicles',
      minzoom: 8,
      filter: ['!', ['get', 'stopped']],
      layout: {
        'text-field': '▲',
        'text-font': words.stack,
        'text-rotate': ['get', 'bearing'],
        'text-size': 8,
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: { 'text-color': palette.land },
    },
    {
      id: 'train-label',
      filter: ['step', ['zoom'], ['get', 'solo'], 5, true],
      type: 'symbol',
      source: 'vehicles',
      layout: {
        'text-field': ['get', 'number'],
        'text-font': words.stack,
        'text-size': 11,
        'text-anchor': 'bottom',
        'text-offset': [0, -0.65],
      },
      paint: { 'text-color': palette.ink, 'text-opacity': ofLine(1, 0.25), ...halo },
    },
  ];
  for (const layer of layers) {
    if (
      ('source' in layer && layer.source === 'detail') ||
      layer.layout?.visibility ||
      ['land', 'water', 'border', 'lake', 'province', 'town'].includes(layer.id)
    )
      continue;
    const flight = 'source' in layer && layer.source === 'flights';
    layer.layout ??= {};
    layer.layout.visibility = ['case', ['==', ['global-state', 'flying'], flight], 'visible', 'none'];
  }
  return {
    version: 8,
    transition: { duration: still ? 0 : 220, delay: 0 },
    state: {
      detail: { default: 0 },
      flying: { default: Boolean(flights) },
      leg: { default: '' },
      area: { default: '' },
      line: { default: '' },
    },
    sources: {
      detail: {
        type: 'vector',
        tiles: [`atlas://map/tiles/${edition}/{z}/{x}/{y}.mvt`],
        minzoom: firstZoom,
        maxzoom: lastZoom,
      },
      ground: {
        type: 'vector',
        tiles: [`${location.origin}/ground/{z}/{x}/{y}.pbf`],
        maxzoom: 5,
        promoteId: { territory: 'code' },
      },
      railways: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      vehicles: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      lit: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      journey: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      areas: { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, promoteId: 'id' },
      places: { type: 'geojson', data: places, promoteId: 'code' },
      airports: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      cities: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      points: {
        type: 'geojson',
        cluster: true,
        clusterRadius: 42,
        clusterMaxZoom: 15,
        maxzoom: 17,
        data: { type: 'FeatureCollection', features: [] },
      },
      open: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      flights: { type: 'geojson', data: flights ?? { type: 'FeatureCollection', features: [] }, promoteId: 'code' },
    },
    layers,
  };
}
