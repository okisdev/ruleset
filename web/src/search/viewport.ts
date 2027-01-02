import { textsOf } from 'atlas-pipeline/languages';
import { call } from '@okisdev/foundation';
import type { MapCell, MapPoint, PageDirectory, Viewport } from 'atlas-pipeline/formats';
import { useEffect, useMemo, useState } from 'react';
import { catalog } from '../catalog.ts';
import { kindOf, ORGANIZATIONS, PUBLIC, RAILWAY, TRAVEL } from '../page/kinds.ts';
import { canPreload } from '../page/loading.ts';
import type { Route } from '../page/route.ts';

type Directory = Pick<PageDirectory, 'brands' | 'groups' | 'stores' | 'hotels'>;
const maxCells = 40;

function selection(directory: Directory, route: Route, zoom: number) {
  const { kind, type, id, station, airport, hotel, store, hospital, university } = route;
  const focused = !!(station || airport || hotel || store || hospital || university);
  const stations = focused || (!id && (!kind || (kind === TRAVEL.id && (!type || type === RAILWAY))));
  const institutions = ORGANIZATIONS.filter(({ type: subject, part }) =>
    focused ? route[part] : !id && (!kind || (kind === PUBLIC.id && (!type || type === subject))),
  ).map(({ part }) => part);
  const brands = new Set<string>();
  if (id) {
    for (const key of [id, ...(Object.hasOwn(directory.groups, id) ? directory.groups[id] : [])]) {
      if (Object.hasOwn(directory.hotels, key) || Object.hasOwn(directory.stores, key)) brands.add(key);
    }
  } else if (!focused && (kind || zoom >= 12)) {
    for (const brand of directory.brands)
      if (
        (!kind || kindOf(brand).id === kind) &&
        (!type || brand.type === type) &&
        (directory.hotels[brand.id] || directory.stores[brand.id])
      )
        brands.add(brand.id);
  }
  return { stations, institutions, brands };
}

/** Longitudes may cross the date line or be in another copy of the world. */
function windowOf({ west, east, north, south }: Viewport, margin = 0) {
  const dx = (east - west + (east < west ? 360 : 0)) * margin;
  const dy = (north - south) * margin;
  west -= dx;
  east += dx;
  north += dy;
  south -= dy;
  const offset = Math.floor((west + 180) / 360) * 360;
  const start = west - offset;
  const end = east - offset + (east < west ? 360 : 0);
  return (left: number, bottom: number, right: number, top: number) =>
    south <= top && north >= bottom && ((right >= start && left <= end) || left <= end - 360 || right >= start + 360);
}

export function viewportReader(directory: Directory, origin: string) {
  const labels = new Map(directory.brands.map((b) => [b.id, b]));
  const cache = new Map<string, MapPoint[]>();
  const warming = new Map<string, { file: Promise<MapPoint[]>; controller: AbortController }>();
  let index: MapCell[] | undefined;
  let revision = '';

  function keep(id: string, points: MapPoint[]) {
    cache.delete(id);
    cache.set(id, points);
    if (cache.size > maxCells) cache.delete(cache.keys().next().value!);
  }

  async function fetchCell(id: string, signal: AbortSignal) {
    if (!/^[0-9a-f]{16}$/.test(id)) throw new Error('Invalid map cell ID');
    const points = await catalog<MapPoint[]>(origin, `catalog/map/${id}.json`, undefined, signal);
    signal.throwIfAborted();
    if (
      !Array.isArray(points) ||
      !points.every((p) => Array.isArray(p?.position) && p.position.length === 2 && p.position.every(Number.isFinite))
    )
      throw new Error('Invalid map cell');
    keep(id, points);
    return points;
  }

  function trim(keep: Set<string> = new Set()): undefined {
    for (const [id, { controller }] of warming)
      if (!keep.has(id)) {
        controller.abort();
        warming.delete(id);
      }
  }

  function preload(id: string) {
    if (warming.has(id)) return;
    const controller = new AbortController();
    const file = fetchCell(id, controller.signal);
    warming.set(id, { file, controller });
    const done = () => {
      if (warming.get(id)?.file === file) warming.delete(id);
    };
    void file.then(done, done);
  }

  async function read(view: Viewport, route: Route, signal: AbortSignal, show?: (points: MapPoint[]) => void) {
    if (view.zoom < 10) return trim();
    const { stations, institutions, brands } = selection(directory, route, view.zoom);
    const landmarks = stations || institutions.length > 0;
    if (!landmarks && !brands.size) {
      trim();
      return [];
    }
    const intersects = windowOf(view);
    function visible(points: MapPoint[]) {
      const rows: MapPoint[] = [];
      for (const point of points) {
        const {
          type,
          region,
          brand,
          position: [x, y],
          near,
        } = point;
        if (near || (route.place && route.place !== region) || !intersects(x, y, x, y)) continue;
        if (type === 'hotel' || type === 'store') {
          if (!brand || !brands.has(brand)) continue;
          const label = labels.get(brand);
          if (type === 'store' && label) {
            const [own] = textsOf(point);
            const suffix = !own || own === label.names.en ? '' : ` · ${own}`;
            rows.push({
              ...point,
              names: Object.fromEntries(Object.entries(label.names).map(([tag, name]) => [tag, name + suffix])),
            });
            continue;
          }
        } else if (type === 'hospital' || type === 'university' ? !institutions.includes(type) : !stations) continue;
        rows.push(point);
      }
      return rows;
    }

    const stop = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
    const warm = canPreload();
    try {
      if (!index) {
        const cells = await catalog<MapCell[]>(origin, 'catalog/map/index.json' + revision, undefined, stop);
        stop.throwIfAborted();
        index = cells;
      }
      const relevant = index.filter(({ layer }) => (layer === 'landmarks' ? landmarks : brands.size));
      const cells = relevant.filter(({ west, south, east, north }) => intersects(west, south, east, north));
      if (cells.length > maxCells) return trim();
      const around = windowOf(view, 0.25);
      const extras =
        warm && !route.area
          ? relevant
              .filter(
                ({ id, west, south, east, north }) =>
                  !cache.has(id) && !intersects(west, south, east, north) && around(west, south, east, north),
              )
              .slice(0, Math.min(2, maxCells - cells.length))
          : [];
      trim(new Set([...cells, ...extras].map((c) => c.id)));
      const missing: number[] = [];
      const selected = cells.map(({ id }, i) => {
        const points = cache.get(id);
        if (points) {
          keep(id, points);
          return visible(points);
        }
        missing.push(i);
        return [];
      });
      let next = 0;
      let failed = false;
      if (missing.length && selected.some((rows) => rows.length)) show?.(selected.flat());
      async function load() {
        while (next < missing.length) {
          stop.throwIfAborted();
          const i = missing[next++];
          try {
            const { id } = cells[i];
            const ahead = warming.get(id);
            const points =
              cache.get(id) ??
              (ahead
                ? await call('nearby places', { signal: stop, within: 10_000 }, () => ahead.file)
                : await fetchCell(id, stop));
            stop.throwIfAborted();
            selected[i] = visible(points);
            if (selected[i].length) show?.(selected.flat());
          } catch {
            stop.throwIfAborted();
            failed = true;
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(missing.length, warm ? 4 - warming.size : 2) }, load));
      stop.throwIfAborted();
      if (failed) throw new Error('Incomplete map cells');
      for (const { id } of extras) if (!cache.has(id)) preload(id);
      return selected.flat();
    } catch (error) {
      if (!signal.aborted) {
        index = undefined;
        revision = '?retry=' + Date.now();
      }
      throw error;
    }
  }
  return Object.assign(read, { trim });
}

export function useViewportPoints(view: Viewport | undefined, directory: Directory | undefined, route: Route) {
  const read = useMemo(() => directory && viewportReader(directory, location.origin), [directory]);
  useEffect(() => () => read?.trim(), [read]);
  const [attempt, setAttempt] = useState(0);
  const { place, area, kind, type, id, airport, station, hotel, store, hospital, university } = route;
  const scope = useMemo(
    () => ({ place, area, kind, type, id, airport, station, hotel, store, hospital, university }),
    [place, area, kind, type, id, airport, station, hotel, store, hospital, university],
  );
  const active = view && view.zoom >= 10 ? view : undefined;
  const [result, setResult] = useState<{
    scope: Route;
    view: Viewport;
    points?: MapPoint[];
    state: 'partial' | 'ready' | 'failed';
  }>();
  useEffect(() => {
    if (!read || !active) return read?.trim();
    const controller = new AbortController();
    const { signal } = controller;
    let frame = 0;
    let partial: MapPoint[] | undefined;
    const show = (points: MapPoint[]) => {
      partial = points;
      if (!frame && !signal.aborted)
        frame = requestAnimationFrame(() => {
          frame = 0;
          setResult({ scope, view: active, points: partial, state: 'partial' });
        });
    };
    read(active, scope, signal, show).then(
      (points) => {
        cancelAnimationFrame(frame);
        if (!signal.aborted) setResult({ scope, view: active, points, state: 'ready' });
      },
      () => {
        cancelAnimationFrame(frame);
        if (!signal.aborted) setResult({ scope, view: active, points: partial, state: 'failed' });
      },
    );
    return () => {
      cancelAnimationFrame(frame);
      controller.abort();
    };
  }, [read, active, scope, attempt]);
  const current = active && result?.scope === scope ? result : undefined;
  const points = useMemo(() => {
    if (!current || !active || current.view === active) return current?.points;
    const inside = windowOf(active);
    return current.points?.filter(
      ({ position: [x, y], type }) =>
        inside(x, y, x, y) && (active.zoom >= 12 || scope.kind || scope.id || (type !== 'hotel' && type !== 'store')),
    );
  }, [active, current, scope]);
  const state = current?.view === active ? current?.state : undefined;
  return {
    points,
    pending: !!read && !!active && (!state || state === 'partial'),
    failed: state === 'failed',
    retry: () => {
      setResult((before) => before && { ...before, state: 'partial' });
      setAttempt((n) => n + 1);
    },
  };
}
