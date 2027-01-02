import { atHour } from '../../transport/draw.ts';
import { Waiting } from '../address.tsx';
import { useWords } from '../language.ts';
import { clock, Item, placeLit, PlaceRow, placeRoute, type Props } from './parts.tsx';

const most = 12;

/** How many people enter and leave in each hour, at the open place or in the whole network with its busiest places. */
export function Demand({ view, route, go }: Props) {
  const { transport: l, tag } = useWords();
  const { net, demand, hour, stop } = view;
  if (!demand.value) return <Waiting {...demand} />;
  const { month, places } = demand.value;
  const number = new Intl.NumberFormat(tag);
  const bars = Array.from({ length: 24 }, (_, i) =>
    atHour(demand.value!, i).reduce((sum, [, count]) => sum + count, 0),
  );
  const top = Math.max(1, ...bars);
  const busiest = stop
    ? []
    : atHour(demand.value, hour)
        .sort((a, b) => b[1] - a[1])
        .slice(0, most);
  const title = new Intl.DateTimeFormat(tag, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(month),
  );
  return (
    <>
      <div className="bars">
        {bars.map((count, i) => {
          const label = `${clock(i * 3600)} · ${number.format(count)}`;
          return (
            <button
              key={i}
              type="button"
              aria-label={label}
              aria-pressed={hour === i}
              title={label}
              onClick={() => go({ ...route, at: clock(i * 3600) })}
            >
              <span style={{ blockSize: `${Math.max(2, (100 * count) / top)}%` }} />
            </button>
          );
        })}
      </div>
      <div className="ticks">
        <span>00</span>
        <strong>
          {clock(hour * 3600)} · {number.format(bars[hour])}
        </strong>
        <span>23</span>
      </div>
      <p className="note">{[l.month, title, l.demandNote].join(' · ')}</p>
      {busiest.length > 0 && (
        <ul className="rows">
          {busiest.map(([id]) => {
            const place = net.place(id);
            return (
              place && (
                <Item key={id} lit={placeLit(place)}>
                  <PlaceRow net={net} place={place} to={placeRoute(route, id, { layer: route.layer })} go={go}>
                    {l.entries} {number.format(places[id][2 * hour])} · {l.exits}{' '}
                    {number.format(places[id][2 * hour + 1])}
                  </PlaceRow>
                </Item>
              )
            );
          })}
        </ul>
      )}
    </>
  );
}
