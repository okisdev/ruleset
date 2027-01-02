import { request } from '@okisdev/foundation';
import type { Named } from 'atlas-pipeline/formats';

export interface AccessPoint extends Named {
  id: string;
  position: [number, number];
  kind: 'entrance' | 'gate' | 'facility';
  station?: string;
  airport?: string;
  terminal?: string;
  ref?: string;
  level?: string;
  source: string;
}

export interface AccessFile {
  notice: string;
  points: AccessPoint[];
}

export const accessBounds: Record<string, [number, number, number, number]> = {
  cn: [121.17, 30.95, 121.92, 31.49],
  hk: [113.82, 22.15, 114.46, 22.57],
  jp: [139.52, 35.47, 140.46, 35.86],
  tw: [121.15, 24.92, 121.72, 25.24],
  us: [-74.29, 40.47, -73.68, 40.95],
};

export async function readAccess(region: string): Promise<AccessFile> {
  if (!Object.hasOwn(accessBounds, region)) return { notice: '', points: [] };
  const response = await request(new URL('/access/' + region + '.json', location.origin), {
    within: 10_000,
    limit: 2 * 1024 * 1024,
    redirects: 'refuse',
  });
  const data = response.json() as AccessFile;
  const [west, south, east, north] = accessBounds[region];
  if (
    !data?.notice ||
    !Array.isArray(data.points) ||
    data.points.some(
      (p) =>
        !p?.id ||
        !/^osm-\d+$/.test(p.id) ||
        p.source !== 'https://www.openstreetmap.org/node/' + p.id.slice(4) ||
        !p.names?.en ||
        !['gate', 'entrance', 'facility'].includes(p.kind) ||
        !Array.isArray(p.position) ||
        p.position.length !== 2 ||
        !p.position.every(Number.isFinite) ||
        p.position[0] < west ||
        p.position[0] > east ||
        p.position[1] < south ||
        p.position[1] > north,
    )
  )
    throw new Error('Invalid access data');
  return data;
}
