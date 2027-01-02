import { indoorPath, type WalkMode } from '../search/indoor.ts';
import { useState } from 'react';
import type { StationPlan } from 'atlas-pipeline/formats';
import type { NetworkEntry } from 'atlas-pipeline/transport/model';
import { graphOf, planOf } from '../transport/data.ts';
import { Waiting } from './address.tsx';
import { useWords } from './language.ts';
import { useLoaded } from './transport/hooks.ts';

interface Inside {
  network: NetworkEntry;
  place: string;
  exit?: string;
}
type XY = [number, number];
const walkModes = { short: 'short', stepFree: 'avoidSteps', outsideGates: 'avoidGates' } as const;

function FloorMap({ network, place, exit, plan }: Inside & { plan: StationPlan }) {
  const { transport: l, field } = useWords();
  const source = network.sources.find(({ id }) => id === network.layers.plans);
  const [idx, index] = useState(() => {
    const i = plan.floors.findIndex((f) =>
      exit ? f.facilities.some((a) => a.ref === exit) : /concourse/i.test(f.name),
    );
    return i < 0 ? 0 : i;
  });
  const current = plan.floors[idx];
  const [walk, setWalk] = useState(false);
  const graph = useLoaded(walk ? `${network.id} ${place}` : undefined, () => graphOf(network.id, place));
  const [mode, setMode] = useState<WalkMode>('short');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const choices = plan.floors.flatMap((fl, i) =>
    fl.facilities.flatMap((f, j) => {
      const key = i + '/' + j;
      return graph.value &&
        Object.hasOwn(graph.value.anchors, key) &&
        ['platform', 'entry', 'faregate', 'information', 'restroom.wheelchair', 'elevator'].includes(f.kind)
        ? [
            {
              key,
              f,
              label:
                fl[field] +
                ' · ' +
                (f[field] || f.kind) +
                (fl.facilities.filter((item) => item[field] === f[field]).length > 1 ? ' · #' + (j + 1) : ''),
            },
          ]
        : [];
    }),
  );
  const from = start || choices.find((c) => c.f.ref && (!exit || c.f.ref === exit))?.key || choices[0]?.key;
  const to = end || choices.find((c) => c.f.kind === 'platform')?.key || choices.at(-1)?.key;
  const pathInfo = graph.value && from && to ? indoorPath(graph.value, from, to, mode) : undefined;
  const height = current.facilities[0]?.point[2];
  const visible = pathInfo?.steps.filter(
    (x) => height !== undefined && Math.min(Math.abs(x.from[2] - height), Math.abs(x.to[2] - height)) < 1.5,
  );

  const [item, focus] = useState<string>();
  const points = current.rings.flat();
  const lon = points.map((p) => p[0]),
    lat = points.map((p) => p[1]);
  const left = Math.min(...lon),
    top = Math.max(...lat);
  const w = (Math.max(...lon) - left) * 103000,
    h = (top - Math.min(...lat)) * 111000;
  const scale = Math.min(300 / Math.max(1, w), 192 / Math.max(1, h));
  const xy = ([a, b]: number[]) => [
    (a - left) * 103000 * scale + (300 - w * scale) / 2 + 10,
    (top - b) * 111000 * scale + (192 - h * scale) / 2 + 10,
  ];
  const path = (rings: XY[][]) =>
    rings.map((r) => 'M' + r.map((point) => xy(point).join(',')).join('L') + 'Z').join(' ');
  const groups = Map.groupBy(current.facilities, (f) => f[field] || f.kind);
  const selected = item ? groups.get(item) : current.facilities.filter((f) => exit && f.ref === exit);
  return (
    <>
      <div className="rail-date">
        <select
          aria-label={l.floor}
          value={idx}
          onChange={(e) => {
            index(Number(e.target.value));
            focus(undefined);
          }}
        >
          {plan.floors.map((f, i) => (
            <option key={i} value={i}>
              {f[field]} · {f.ordinal}
            </option>
          ))}
        </select>
      </div>
      <svg className="floor-plan" role="img" aria-label={current[field]} viewBox="0 0 320 212">
        <path
          d={path(current.rings)}
          fill="currentColor"
          fillRule="evenodd"
          fillOpacity=".09"
          stroke="currentColor"
          strokeOpacity=".6"
        />
        <path
          d={path(current.units)}
          fill="currentColor"
          fillRule="evenodd"
          fillOpacity=".14"
          stroke="currentColor"
          strokeWidth=".5"
          strokeOpacity=".36"
        />
        {visible?.map((step, i) => (
          <path
            key={'leg' + i}
            d={'M' + xy(step.from).join(',') + 'L' + xy(step.to).join(',')}
            stroke="#dc5824"
            strokeWidth={3}
            strokeLinecap="round"
          />
        ))}
        {current.facilities.map((f, i) => {
          const [cx, cy] = xy(f.point);
          return (
            <circle
              key={i}
              cx={cx}
              cy={cy}
              r={f.ref ? 3.2 : 1.8}
              fill={f.ref ? '#008875' : f.kind === 'elevator' ? '#cb7314' : '#4582c4'}
              onClick={() => focus(f[field] || f.kind)}
            >
              <title>{f[field]}</title>
            </circle>
          );
        })}
        {selected?.map((point, i) => (
          <circle
            key={i}
            cx={xy(point.point)[0]}
            cy={xy(point.point)[1]}
            r="6"
            stroke="currentColor"
            fill="none"
            strokeWidth="2"
          />
        ))}
      </svg>
      <nav className="floor-items">
        {[...groups.entries()].map(([label, items]) => (
          <button
            key={label}
            type="button"
            aria-pressed={item === label}
            onClick={() => focus(label === item ? undefined : label)}
          >
            {label}
            {items.length > 1 ? ' · ' + items.length : ''}
          </button>
        ))}
      </nav>
      <details className="transit-details inside-path" open={walk} onToggle={(e) => setWalk(e.currentTarget.open)}>
        <summary>{l.indoorWalk}</summary>
        {!graph.value ? (
          <Waiting {...graph} />
        ) : (
          <>
            {([from, to] as const).map((value, i) => (
              <div className="rail-date" key={i}>
                <select
                  value={value}
                  aria-label={i === 0 ? l.insideFrom : l.to}
                  onChange={(e) => {
                    const v = e.target.value;
                    (i ? setEnd : setStart)(v);
                    index(Number(v.split('/')[0]));
                    focus(undefined);
                  }}
                >
                  {choices.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            ))}
            <nav className="rail-actions">
              {(Object.keys(walkModes) as WalkMode[]).map((m) => (
                <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
                  {l[walkModes[m]]}
                </button>
              ))}
            </nav>
            {pathInfo ? (
              <p className="inside-result">
                {pathInfo.metres} m ·{' '}
                {pathInfo.steps
                  .filter((s, i, all) => !i || s.kind !== all[i - 1].kind)
                  .map((s) => l.paths[s.kind])
                  .join(' → ')}
              </p>
            ) : (
              <p>{l.noPath}</p>
            )}
            <p className="rail-note">{l.indoorNote}</p>
          </>
        )}
      </details>
      <small className="credit">
        {plan.asOf.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')}
        {source && (
          <>
            {' · '}
            <a href={source.url} target="_blank" rel="noopener">
              {source.name}
            </a>
          </>
        )}
      </small>
    </>
  );
}
/** The floors of a station, which open at once for somebody who asked for one of its exits. */
export function Indoors({ network, place, exit }: Inside) {
  const [show, set] = useState(!!exit);
  const { transport: l } = useWords();
  const plan = useLoaded(show ? `${network.id} ${place}` : undefined, () => planOf(network.id, place));
  return (
    <details open={show} className="transit-details floor" onToggle={(e) => set(e.currentTarget.open)}>
      <summary>{l.indoor}</summary>
      {show &&
        (plan.value ? (
          <FloorMap network={network} place={place} exit={exit} plan={plan.value} />
        ) : (
          <Waiting {...plan} />
        ))}
    </details>
  );
}
