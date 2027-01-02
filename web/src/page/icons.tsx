import {
  BusIcon,
  GraduationCapIcon,
  HelicopterIcon,
  HospitalIcon,
  LocomotiveIcon,
  MapPinIcon,
  PlaneIcon,
  ShapesIcon,
  ShipIcon,
  SubwayIcon,
  TramIcon,
} from '@mokiea/react/icon';
import type { Airport, OrganizationKind, Station } from 'atlas-pipeline/formats';
import type { Mode, PlaceKind } from 'atlas-pipeline/transport/model';
import type { Kind } from './kinds.ts';
import { FLAGLESS, KIND, TYPE } from './signs.ts';

/** The sign of a category, or of a type within it. */
export function KindIcon({ kind, type }: { kind: string; type?: string }) {
  const Sign = (type !== undefined && TYPE[type]) || KIND[kind as Kind['id']] || ShapesIcon;
  return <Sign />;
}

export function AirportIcon({ airport: { type } }: { airport: Airport }) {
  if (type === 'heliport') return <HelicopterIcon />;
  return type === 'seaplane' ? <ShipIcon /> : <PlaneIcon />;
}

export function StationIcon({ station: { type } }: { station: Pick<Station, 'type'> }) {
  if (type === 'metro') return <SubwayIcon />;
  return type === 'light-rail' ? <TramIcon /> : <LocomotiveIcon />;
}

const rail: ReadonlySet<Mode> = new Set(['high-speed', 'intercity', 'suburban', 'rail']);
const street: ReadonlySet<Mode> = new Set(['light-rail', 'tram', 'funicular', 'cable-car']);
export function ModeIcon({ mode }: { mode?: Mode }) {
  if (mode === 'bus') return <BusIcon />;
  if (mode === 'ferry') return <ShipIcon />;
  if (!mode || rail.has(mode)) return <LocomotiveIcon />;
  return street.has(mode) ? <TramIcon /> : <SubwayIcon />;
}
export function PlaceIcon({ kind }: { kind: PlaceKind }) {
  if (kind === 'airport' || kind === 'terminal' || kind === 'gate') return <PlaneIcon />;
  if (kind === 'port') return <ShipIcon />;
  return kind === 'stop' ? <BusIcon /> : <SubwayIcon />;
}

export function OrganizationIcon({ kind }: { kind: OrganizationKind }) {
  return kind === 'hospitals' ? <HospitalIcon /> : <GraduationCapIcon />;
}

export function Flag({ place }: { place: string }) {
  if (FLAGLESS.includes(place)) return <MapPinIcon />;
  return <img className="flag" src={`/flags/${place}.png`} alt="" loading="lazy" />;
}
