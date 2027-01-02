import { languageFor } from 'atlas-pipeline/languages';
import { addProtocol, type Map as World, type ExpressionSpecification, type LayerSpecification } from 'maplibre-gl';
import { firstZoom, lastZoom, tileAt, tilePath, type Tile } from '../tiles.ts';
import { detailReader } from './loading.ts';
import type { Palette } from './style.ts';
import type { Words } from './words/en.ts';

export function registerBasemap() {
  const tiles = detailReader(location.origin);
  addProtocol('atlas', async ({ url }, { signal }) => ({
    data: await tiles.load(url.slice('atlas://map'.length), signal),
  }));
  return tiles;
}

export type MapStatus = 'loading' | 'ready' | 'overview' | { retry: () => void };

export function watchBasemap(map: World, notify: (state: MapStatus) => void) {
  const failed = new Set<string>();
  let previous = '';
  const reveal = (value: number) => {
    if (map.getGlobalState().detail !== value) map.setGlobalStateProperty('detail', value);
  };
  const retry = () => {
    const ids = [...failed];
    failed.clear();
    for (const [name, tiles] of coverage()) {
      const missing = tiles.filter((t) => ids.includes(tilePath(t)));
      if (missing.length && map.getSource(name)) map.refreshTiles(name, missing);
    }
    status();
  };
  function coverage() {
    const ground = map.coveringTiles({ tileSize: 512, maxzoom: 5 }).map((t) => t.canonical);
    const detail = map
      .coveringTiles({ tileSize: 512, minzoom: firstZoom, maxzoom: lastZoom })
      .map((t) => t.canonical)
      .filter((t) => tileAt(tilePath(t)));
    return [
      ['ground', ground],
      ['detail', detail],
    ] as const;
  }
  function status() {
    if (!map.getSource('ground') || !map.getSource('detail')) return;
    const [[, ground], [, detail]] = coverage();
    const visible = [...ground, ...detail];
    for (const path of failed) if (!visible.some((t) => tilePath(t) === path)) failed.delete(path);
    const state = failed.size
      ? 'failed'
      : !map.isSourceLoaded('ground') || (detail.length && !map.isSourceLoaded('detail'))
        ? 'loading'
        : !detail.length && map.getZoom() >= 10
          ? 'overview'
          : 'ready';
    if (!detail.length) reveal(0);
    else if (state === 'ready') reveal(1);
    if (state === previous) return;
    previous = state;
    notify(state === 'failed' ? { retry } : state);
  }
  map.on('error', (event) => {
    const { sourceId, tile } = event as typeof event & { sourceId?: string; tile?: { tileID: { canonical: Tile } } };
    if (!tile || (sourceId !== 'ground' && sourceId !== 'detail')) return;
    failed.add(tilePath(tile.tileID.canonical));
    status();
  });
  map.on('sourcedata', (event) => {
    if (event.sourceId !== 'detail' && event.sourceId !== 'ground') return;
    if (event.coord) {
      const id = event.coord.canonical;
      failed.delete(tilePath(id));
      if (event.sourceId === 'detail' && tileAt(tilePath(id))) reveal(1);
    }
    if (!map.isMoving()) status();
  });
  map.on('sourcedataloading', (e) => {
    if ((e.sourceId === 'detail' || e.sourceId === 'ground') && !map.isMoving()) status();
  });
  map.on('style.load', () => {
    failed.clear();
    status();
  });
  map.on('moveend', status);
  map.on('idle', status);
}

export function localName({ tag }: Pick<Words, 'tag'>): ExpressionSpecification {
  const [language] = tag.split('-');
  return ['coalesce', ['get', `name:${languageFor(tag)}`], ['get', `name:${language}`], ['get', 'name'], ''];
}

export function localLayers(colors: Palette, words: Words, water: ExpressionSpecification): LayerSpecification[] {
  const night = colors.land === '#1f1f22';
  const source = 'detail';
  const road = night ? '#52555c' : '#ffffff';
  const paving = night ? '#2c2e33' : '#eeeff1';
  const edge = night ? '#3c4049' : '#d7dadd';
  const green = night ? '#203a35' : '#dcebe2';
  const kind: ExpressionSpecification = ['get', 'kind'];
  const detail: ExpressionSpecification = ['get', 'kind_detail'];
  const text = { 'text-font': words.stack, 'text-field': localName(words), 'text-size': 11, 'text-padding': 4 };
  const paint = { 'text-color': colors.quiet, 'text-halo-color': colors.land, 'text-halo-width': 1.3 };
  const opacity: ExpressionSpecification = ['number', ['global-state', 'detail'], 0];
  const fade: ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], 6, 0, 9, opacity];
  return [
    {
      id: 'terrain',
      source,
      'source-layer': 'earth',
      type: 'fill',
      paint: { 'fill-color': paving, 'fill-opacity': fade, 'fill-antialias': false },
    },
    {
      id: 'parks',
      source,
      'source-layer': 'landuse',
      type: 'fill',
      minzoom: 8,
      filter: [
        'in',
        kind,
        [
          'literal',
          [
            'park',
            'forest',
            'wood',
            'nature_reserve',
            'grass',
            'recreation_ground',
            'garden',
            'golf_course',
            'aerodrome',
            'hospital',
            'university',
          ],
        ],
      ],
      paint: {
        'fill-color': ['match', kind, 'aerodrome', colors.few, ['hospital', 'university'], edge, green],
        'fill-opacity': ['*', 0.8, opacity],
      },
    },
    {
      id: 'shore',
      source,
      'source-layer': 'water',
      type: 'fill',
      filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'fill-color': water, 'fill-opacity': fade, 'fill-antialias': false },
    },
    {
      id: 'river',
      source,
      'source-layer': 'water',
      type: 'line',
      minzoom: 10,
      filter: ['==', ['geometry-type'], 'LineString'],
      paint: {
        'line-color': water,
        'line-opacity': opacity,
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.7, 16, 3],
      },
    },
    {
      id: 'blocks',
      source,
      'source-layer': 'buildings',
      type: 'fill',
      minzoom: 13,
      paint: {
        'fill-color': night ? '#45494f' : '#dcdfe4',
        'fill-outline-color': edge,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 15, ['*', 0.95, opacity]],
      },
    },
    {
      id: 'minor-streets',
      source,
      'source-layer': 'roads',
      type: 'line',
      minzoom: 12,
      filter: ['match', kind, 'minor_road', true, 'path', ['>=', ['zoom'], 15], false],
      paint: {
        'line-color': road,
        'line-opacity': ['*', 0.85, opacity],
        'line-width': [
          'interpolate',
          ['exponential', 1.5],
          ['zoom'],
          12,
          0.6,
          16,
          ['case', ['==', kind, 'path'], 1.4, 5],
        ],
      },
    },
    ...[true, false].map((outline): LayerSpecification => ({
      id: outline ? 'street-edge' : 'streets',
      source,
      'source-layer': 'roads',
      type: 'line',
      minzoom: 8,
      filter: ['in', kind, ['literal', ['major_road', 'highway', 'aeroway']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': outline
          ? edge
          : ['match', kind, 'highway', night ? '#777368' : '#fff3cf', 'aeroway', night ? '#666b75' : '#b5bcc7', road],
        'line-width': [
          'interpolate',
          ['exponential', 1.4],
          ['zoom'],
          8,
          outline ? 1 : 0.6,
          12,
          outline ? 3 : 2,
          16,
          ['+', outline ? 2 : 0, ['match', kind, 'highway', 12, 'aeroway', 5, 8]],
        ],
        'line-opacity': ['*', opacity, ['case', ['==', ['get', 'is_tunnel'], true], 0.45, 1]],
      },
    })),
    {
      id: 'tracks',
      source,
      'source-layer': 'roads',
      type: 'line',
      minzoom: 10,
      filter: [
        'all',
        ['==', kind, 'rail'],
        ['in', detail, ['literal', ['rail', 'subway', 'light_rail', 'monorail', 'tram', 'funicular']]],
        ['!', ['has', 'service']],
      ],
      paint: {
        'line-color': ['case', ['==', detail, 'rail'], colors.quiet, colors.accent],
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.6, 16, 2.3],
        'line-opacity': ['*', 0.65, opacity],
      },
    },
    {
      id: 'street-name',
      source,
      'source-layer': 'roads',
      type: 'symbol',
      minzoom: 13,
      filter: ['all', ['has', 'name'], ['in', kind, ['literal', ['highway', 'major_road', 'minor_road']]]],
      layout: { ...text, 'symbol-placement': 'line', 'symbol-spacing': 320, 'text-max-angle': 25 },
      paint,
    },
    {
      id: 'neighbourhood',
      source,
      'source-layer': 'places',
      type: 'symbol',
      minzoom: 10,
      filter: [
        'all',
        ['in', kind, ['literal', ['neighbourhood', 'macrohood', 'locality']]],
        ['!', ['in', detail, ['literal', ['city', 'country']]]],
        ['>=', ['zoom'], ['coalesce', ['get', 'min_zoom'], 10]],
      ],
      layout: { ...text, 'symbol-sort-key': ['coalesce', ['get', 'sort_key'], 0], 'text-padding': 12, 'text-size': 12 },
      paint: { ...paint, 'text-color': colors.ink },
    },
  ];
}
