import { titleOf } from 'atlas-pipeline/languages';
import { airportRoute } from '../search/names.ts';
import type { AirportGuide } from 'atlas-pipeline/formats';
import { readGuide } from '../search/read.ts';
import { useAsked, Waiting } from './address.tsx';
import { useWords } from './language.ts';
import { Go, type Shared } from './panel.tsx';

type Props = Pick<Shared, 'directory' | 'go'> & { airport?: string; station?: string; airline?: string };
type Terminal = AirportGuide['terminals'][number];

export function Reference({ record }: { record: { sources: string[]; checked: string; notice?: string } }) {
  const w = useWords();
  return (
    <small className="credit">
      {w.checked} {record.checked} · {w.guide.source}
      {record.sources.map((url, i) => (
        <a
          key={url}
          className="evidence"
          href={url}
          target="_blank"
          rel="noreferrer"
          aria-label={w.guide.source + ' ' + (i + 1) + ' · ' + new URL(url).hostname}
        >
          {' '}
          {new URL(url).hostname === 'sistemas.anac.gov.br' ? 'ANAC' : i + 1}
        </a>
      ))}
      {' · '}
      <a href="/latest/NOTICE.txt" target="_blank" rel="noreferrer">
        {w.data.license}
      </a>
      {record.notice && <span className="credit">{record.notice}</span>}
    </small>
  );
}

function destination(directory: Shared['directory'], id: string) {
  const airport = directory.airports.find((entry) => entry.id === id);
  return airport ? airportRoute(airport) : { airport: id };
}

const codeOf = (directory: Shared['directory'], id: string) =>
  directory.airports.find((airport) => airport.id === id)?.iata ?? id;

function CheckIn({ t, airline, directory, go }: Props & { t: Terminal }) {
  const { guide: w, tag } = useWords();
  const entries = t.checkIn.filter((c) => !airline || c.brand === airline);
  if (!entries.length) return null;
  return (
    <>
      {!airline && <b>{w.typical}</b>}
      {entries.map(({ brand, counters, service, wing, floor }, i) => (
        <p key={i}>
          {airline ? (
            <Go go={go} to={destination(directory, t.airport)}>
              {codeOf(directory, t.airport)} · {t.terminal}
            </Go>
          ) : (
            <Go go={go} to={{ id: brand }}>
              {titleOf(
                directory.brands.find((b) => b.id === brand),
                tag,
              ) ?? brand}
            </Go>
          )}
          {' · '}
          {[service && w[service], wing, floor, counters].filter(Boolean).join(' · ')}
        </p>
      ))}
    </>
  );
}

/** The terminals of an airport, those next to a station, or where an airline usually checks in. */
function Terminals(props: Props & { guide: AirportGuide; terminals: Terminal[] }) {
  const { directory, airline, go, guide, terminals } = props;
  const { guide: w, tag } = useWords();
  const targets = new Map(guide.terminals.map((t) => [t.id, t]));
  return (
    <div className="columns">
      {terminals.map((t) => (
        <div key={t.id} className="access">
          {!airline && (
            <>
              <b>
                <Go go={go} to={destination(directory, t.airport)}>
                  {codeOf(directory, t.airport)} · {t.terminal}
                </Go>
              </b>
              {t.stations.map((id) => {
                const stop = guide.stations.find((s) => s.id === id);
                return (
                  stop && (
                    <p key={id}>
                      <Go go={go} to={{ station: id, place: stop.region }}>
                        {titleOf(stop, tag)}
                      </Go>
                      {t.walkMinutes && ' · ' + w.walkTime(t.walkMinutes)}
                      {t.stationVia && ' · ' + w.via(targets.get(t.stationVia)!.terminal)}
                    </p>
                  )
                );
              })}
              {t.transfers.map((x, i) => {
                const target = targets.get(x.to)!;
                return (
                  <p key={i}>
                    →{' '}
                    {target.airport === t.airport ? (
                      target.terminal
                    ) : (
                      <Go go={go} to={destination(directory, target.airport)}>
                        {codeOf(directory, target.airport)} · {target.terminal}
                      </Go>
                    )}{' '}
                    ·{' '}
                    {[w[x.mode], w[x.area], x.via, x.minutes && w.minutes(x.minutes, x.maxMinutes)]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                );
              })}
            </>
          )}
          <CheckIn {...props} t={t} />
          <p>
            <a target="_blank" rel="noreferrer" href={t.map}>
              {w.map}
            </a>
          </p>
          <Reference record={t} />
        </div>
      ))}
    </div>
  );
}

function Facilities({ facilities }: { facilities: AirportGuide['facilities'] }) {
  const { guide: w, tag } = useWords();
  return (
    <div className="columns">
      {facilities.map((f) => (
        <div key={f.id} className="access">
          <b>{titleOf(f, tag)}</b>
          <p>
            {[w[f.kind], f.terminal, w[f.side], f.level, f.nearGate && w.gate(f.nearGate)].filter(Boolean).join(' · ')}
          </p>
          {f.eligibility && (
            <a href={f.eligibility} target="_blank" rel="noreferrer">
              {f.hours === f.eligibility ? w.entryHours : w.entry}
            </a>
          )}
          {f.hours && f.hours !== f.eligibility && (
            <a href={f.hours} target="_blank" rel="noreferrer">
              {w.hours}
            </a>
          )}
          <Reference record={f} />
        </div>
      ))}
    </div>
  );
}

function Service({ service }: { service: AirportGuide['services'][number] }) {
  const { guide: w, tag } = useWords();
  const { apps, loyalty, links } = service;
  return (
    <>
      {links && (
        <div className="chips">
          {(['manageBooking', 'checkIn', 'flightStatus', 'contact'] as const).map(
            (k) =>
              links[k] && (
                <a key={k} href={links[k]} rel="noreferrer" target="_blank">
                  {w[k]}
                </a>
              ),
          )}
          {apps?.ios && (
            <a target="_blank" rel="noreferrer" href={'https://apps.apple.com/app/id' + apps.ios}>
              App Store
            </a>
          )}
          {apps?.android && (
            <a target="_blank" rel="noreferrer" href={'https://play.google.com/store/apps/details?id=' + apps.android}>
              Google Play
            </a>
          )}
        </div>
      )}
      {loyalty && (
        <p>
          {w.loyalty} ·{' '}
          <a target="_blank" rel="noreferrer" href={loyalty.url}>
            {titleOf(loyalty, tag)}
          </a>{' '}
          · {loyalty.currency}
        </p>
      )}
      <Reference record={service} />
    </>
  );
}

/** Whether the guide knows an airport, a station or an airline. */
export const isGuided = (
  { guide }: Shared['directory'],
  { airport, station, airline }: Omit<Props, 'directory' | 'go'>,
) =>
  airport
    ? guide.airports.includes(airport)
    : station
      ? guide.stations.includes(station)
      : !!airline && guide.airlines.includes(airline);

/** What travellers need at an airport, next to a station or from an airline. */
export function Guide(props: Props) {
  const { directory, airport, station, airline } = props;
  const { guide: w } = useWords();
  const active = isGuided(directory, props);
  const asked = useAsked(active ? 'guide' : undefined, readGuide);
  if (!active) return null;
  const guide = asked.value;
  if (!guide) return <Waiting {...asked} />;
  const terminals = guide.terminals.filter((t) =>
    airport
      ? t.airport === airport
      : station
        ? t.stations.includes(station)
        : t.checkIn.some((c) => c.brand === airline),
  );
  const facilities = guide.facilities.filter((f) => f.airport === airport);
  const service = guide.services.find((s) => s.id === airline);
  return (
    <div className="guide">
      {service && <Service service={service} />}
      {terminals.length > 0 && (
        <section>
          <h2>{airline ? w.typical : w.access}</h2>
          <Terminals {...props} guide={guide} terminals={terminals} />
        </section>
      )}
      {facilities.length > 0 && (
        <section>
          <h2>{w.facilities}</h2>
          <Facilities facilities={facilities} />
        </section>
      )}
    </div>
  );
}
