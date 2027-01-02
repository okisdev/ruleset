import type { ExpressionSpecification, FilterSpecification, LayerSpecification } from 'maplibre-gl';
import type { Words } from '../words/en.ts';

/** One look for the line that the reader points at, or for all while there is none, and another one for the rest. */
export const ofLine = (own: number | ExpressionSpecification, rest: number): ExpressionSpecification => [
  'case',
  ['in', ['global-state', 'line'], ['literal', ['', null]]],
  own,
  ['==', ['get', 'line'], ['global-state', 'line']],
  own,
  rest,
];

/** What the map draws of an open network. */
export function networkLayers(dark: boolean, words: Words): LayerSpecification[] {
  const colors = dark ? ['#f49566', '#61c9a2', '#c9a6fb', '#86a8d1'] : ['#c64420', '#007f63', '#7c46ae', '#416b9c'];
  const hub: FilterSpecification = [
    'all',
    ['==', ['geometry-type'], 'Point'],
    ['!', ['has', 'urban']],
    ['!', ['has', 'volume']],
  ];
  return [
    {
      id: 'rail-tracks',
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!=', ['get', 'sketch'], true]],
      type: 'line',
      source: 'railways',
      paint: {
        'line-offset': ['coalesce', ['get', 'offset'], 0],
        'line-color': [
          'case',
          ['has', 'color'],
          ['to-color', ['get', 'color']],
          ['match', ['get', 'kind'], 'high-speed', colors[0], 'intercity', colors[1], 'suburban', colors[2], colors[3]],
        ],
        'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.65, 6, 1.35, 12, 2.4, 16, 4],
        'line-opacity': ofLine(['case', ['==', ['get', 'service'], true], 0.4, 0.85], 0.16),
      },
    },
    {
      id: 'transit-sketch',
      source: 'railways',
      type: 'line',
      filter: ['==', ['get', 'sketch'], true],
      paint: {
        'line-color': ['to-color', ['get', 'color']],
        'line-opacity': ofLine(0.9, 0.2),
        'line-width': 2.4,
        'line-dasharray': [2, 2],
      },
    },
    {
      id: 'urban-stop',
      source: 'railways',
      type: 'circle',
      filter: ['==', ['get', 'urban'], true],
      paint: {
        'circle-color': dark ? '#131c2c' : '#fff',
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, ['case', ['==', ['get', 'rank'], 0], 3, 1.3], 14, 4],
        'circle-stroke-color': ['to-color', ['get', 'color']],
        'circle-stroke-width': 1.6,
      },
    },
    {
      id: 'urban-name',
      source: 'railways',
      type: 'symbol',
      filter: ['==', ['get', 'urban'], true],
      minzoom: 9,
      layout: {
        'text-field': ['get', words.field],
        'text-font': words.stack,
        'text-size': 12,
        'text-variable-anchor': ['right', 'left', 'top', 'bottom'],
        'text-radial-offset': 0.65,
        'symbol-sort-key': ['get', 'rank'],
        'text-padding': 6,
      },
      paint: {
        'text-color': dark ? '#efeff1' : '#1c2438',
        'text-halo-color': dark ? '#15191c' : '#ffffff',
        'text-halo-width': 1.5,
      },
    },
    {
      id: 'tap-volume',
      source: 'railways',
      type: 'circle',
      filter: ['==', ['get', 'volume'], true],
      paint: {
        'circle-color': [
          'interpolate',
          ['linear'],
          ['get', 'count'],
          0,
          '#3485bc',
          20000,
          '#169688',
          100000,
          '#df891f',
          300000,
          '#d4403e',
        ],
        'circle-radius': ['interpolate', ['linear'], ['get', 'count'], 0, 1, 20000, 3, 100000, 6, 350000, 10],
        'circle-opacity': 0.72,
      },
    },
    {
      id: 'rail-hub',
      source: 'railways',
      type: 'circle',
      maxzoom: 6,
      filter: hub,
      paint: {
        'circle-color': dark ? '#101012' : '#fff',
        'circle-stroke-color': dark ? '#9fbeff' : '#2448a2',
        'circle-radius': 3,
        'circle-stroke-width': 1.5,
      },
    },
    {
      id: 'rail-hub-name',
      source: 'railways',
      type: 'symbol',
      maxzoom: 6,
      filter: hub,
      layout: {
        'text-field': ['get', words.field],
        'text-font': words.stack,
        'text-variable-anchor': ['right', 'left', 'top', 'bottom'],
        'text-radial-offset': 0.55,
        'text-size': 11,
        'text-padding': 5,
        'symbol-sort-key': ['get', 'rank'],
      },
      paint: {
        'text-color': dark ? '#f5f5f7' : '#1a2845',
        'text-halo-color': dark ? '#191a20' : '#ffffff',
        'text-halo-width': 1.6,
      },
    },
    {
      id: 'rail-trip',
      filter: ['==', ['geometry-type'], 'LineString'],
      source: 'journey',
      type: 'line',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': dark ? '#86afff' : '#1d4ed8', 'line-width': 4, 'line-opacity': 0.93 },
    },
    {
      id: 'rail-call',
      source: 'journey',
      type: 'circle',
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-color': dark ? '#131c2c' : '#ffffff',
        'circle-radius': 5,
        'circle-stroke-color': dark ? '#86afff' : '#1d4ed8',
        'circle-stroke-width': 2,
      },
    },
    {
      id: 'rail-call-name',
      source: 'journey',
      type: 'symbol',
      filter: ['==', ['geometry-type'], 'Point'],
      layout: {
        'text-field': ['get', words.field],
        'text-font': words.stack,
        'text-size': 13,
        'text-variable-anchor': ['right', 'left', 'top', 'bottom'],
        'text-radial-offset': 0.8,
        'symbol-sort-key': ['get', 'rank'],
      },
      paint: {
        'text-color': dark ? '#efeff1' : '#102041',
        'text-halo-color': dark ? '#101012' : '#ffffff',
        'text-halo-width': 1.5,
      },
    },
  ];
}
