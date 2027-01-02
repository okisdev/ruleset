import * as Dialog from '@mokiea/react/dialog';
import {
  BusIcon,
  BedIcon,
  DoorOpenIcon,
  CircleInfoIcon,
  TicketIcon,
  GraduationCapIcon,
  HospitalIcon,
  LocomotiveIcon,
  MapPinIcon,
  PlaneIcon,
  StoreIcon,
  SubwayIcon,
  TramIcon,
  ZoomInIcon,
} from '@mokiea/react/icon';
import type { Ref } from 'react';
import type { MapPoint } from './points.ts';
import type { Palette } from './style.ts';
import { useWords } from './language.ts';

export const signs = {
  bus: BusIcon,
  entrance: DoorOpenIcon,
  gate: TicketIcon,
  facility: CircleInfoIcon,
  spot: CircleInfoIcon,
  airport: PlaneIcon,
  station: LocomotiveIcon,
  railway: LocomotiveIcon,
  metro: SubwayIcon,
  'light-rail': TramIcon,
  hotel: BedIcon,
  store: StoreIcon,
  hospital: HospitalIcon,
  university: GraduationCapIcon,
  city: MapPinIcon,
  cluster: ZoomInIcon,
};

export function MapSigns({ container }: { container: Ref<HTMLDivElement> }) {
  return (
    <div hidden ref={container}>
      {Object.entries(signs).map(([type, Icon]) => (
        <span data-sign={type} key={type}>
          <Icon size={16} />
        </span>
      ))}
    </div>
  );
}

export async function imageOf(container: HTMLDivElement | null, type: string, colors: Palette) {
  if (!Object.hasOwn(signs, type)) return;
  const icon = container?.querySelector(`[data-sign="${type}"] svg`);
  if (!icon) return;
  const ink = type === 'airport' || type === 'railway' ? colors.ink : colors.accent;
  const glyph = new XMLSerializer().serializeToString(icon);
  const svg =
    type === 'cluster'
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="84" height="84"><circle cx="42" cy="42" r="39" fill="${colors.accent}" stroke="${colors.land}" stroke-width="5"/></svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" color="${ink}"><circle cx="12" cy="12" r="11" fill="${colors.land}" stroke="${ink}" stroke-width="1.25"/><g transform="translate(4 4)">${glyph}</g></svg>`;
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await image.decode();
  return image;
}

export interface MapChoice {
  key: string;
  type: MapPoint['type'] | 'airport' | 'city' | 'cluster' | 'station';
  name: string;
  open: () => void;
}

export function MapChoices({ items, close }: { items: MapChoice[]; close: () => void }) {
  const words = useWords();
  const labels = {
    bus: words.transport.modes.bus,
    entrance: words.entrances,
    gate: words.boardingGate,
    facility: words.guide.facilities,
    spot: words.transport.network,
    airport: words.airports(1),
    city: words.city,
    hotel: words.kind.stay,
    store: words.kind.shop,
    hospital: words.organization.hospitals,
    university: words.organization.universities,
    station: words.station,
    railway: words.guide.rail,
    metro: words.guide.metro,
    'light-rail': words.station,
    cluster: words.more,
  };
  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Content size="sm" onKeyDown={(e) => e.stopPropagation()}>
        <Dialog.Header close>
          <Dialog.Title>
            {words.map} · {words.results}
          </Dialog.Title>
        </Dialog.Header>
        <Dialog.Body>
          <ul className="rows map-choices">
            {items.map(({ key, type, name, open }) => {
              const Icon = signs[type];
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      open();
                    }}
                  >
                    <Icon />
                    <b>{name}</b>
                    <small>{labels[type]}</small>
                  </button>
                </li>
              );
            })}
          </ul>
        </Dialog.Body>
      </Dialog.Content>
    </Dialog.Root>
  );
}
