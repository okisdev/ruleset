import { titleOf } from 'atlas-pipeline/languages';
import type { Profiles } from 'atlas-pipeline/formats';
import { airframeAge, airframeAt, airframesByOperator } from 'atlas-pipeline/airframes';
import { PlaneIcon } from '@mokiea/react/icon';
import { readProfiles } from '../search/read.ts';
import { useAsked, Waiting } from './address.tsx';
import { Reference } from './guide.tsx';
import { useWords } from './language.ts';
import { Sign } from './mark.tsx';
import { Go, Head, type Shared } from './panel.tsx';

type LinkProps = Pick<Shared, 'directory' | 'go'>;
type Airframe = Profiles['airframes'][number];
type Fleet = Profiles['fleets'][number];

function Registrations({ rows, go }: { rows: Airframe[]; go: Shared['go'] }) {
  const { plane: w } = useWords();
  if (!rows.length) return null;
  return (
    <details>
      <summary>
        {w.registrations} · {rows.length}
      </summary>
      <div className="chips">
        {rows.map((r) => (
          <Go key={r.id} to={{ airframe: r.id }} go={go}>
            {r.registrations.at(-1)?.registration} · {r.msn}
          </Go>
        ))}
      </div>
    </details>
  );
}

export function FleetLink({ brand, directory, go }: LinkProps & { brand: string }) {
  const { plane: w } = useWords();
  const asked = useAsked('aircraft', readProfiles);
  const p = asked.value;
  if (!p) return <Waiting {...asked} />;
  const models = p.fleets.filter((f) => f.airline === brand);
  const frames = airframesByOperator(p.airframes, brand);
  return (
    <section className="guide">
      {models.length > 0 && (
        <details open>
          <summary>
            {w.cabins} · {models.length}
          </summary>
          {models.map((f) => (
            <p key={f.id}>
              <Go to={{ model: f.aircraftType, id: brand }} go={go}>
                {directory.equipment.find((e) => e.id === f.aircraftType)?.name}
              </Go>{' '}
              <span className="version-count">· {w.versions(f.versions.length)}</span>
            </p>
          ))}
        </details>
      )}
      <Registrations rows={frames} go={go} />
    </section>
  );
}

function Cabins({ fleet, directory, go }: LinkProps & { fleet: Fleet }) {
  const { plane: w, comma, tag } = useWords();
  const brand = directory.brands.find((b) => b.id === fleet.airline);
  return (
    <details className="cabins">
      <summary>
        {titleOf(brand, tag)} · {w.versions(fleet.versions.length)}
      </summary>
      <Go to={{ id: fleet.airline }} go={go}>
        {titleOf(brand, tag)}
      </Go>
      {fleet.fleet && (
        <p>
          {fleet.fleet.asOf} · {w.fleet(fleet.fleet.total)}
          {fleet.fleet.onOrder !== undefined && ' · ' + w.orders(fleet.fleet.onOrder)}
        </p>
      )}
      {fleet.fleet?.note && <p>{fleet.fleet.note}</p>}
      {fleet.versions.map((v) => (
        <div key={v.name} className="access">
          <b>
            {v.name} · {w.capacity(v.seats)}
          </b>
          {v.cabins.map((c, i) => (
            <div key={i} className="cabin">
              <p>
                {c.name ?? w[c.class === 'first' ? 'firstClass' : c.class]} · {w.capacity(c.seats)} ·{' '}
                <bdi>{c.layout}</bdi>
              </p>
              <small>
                {[
                  c.pitchInches &&
                    w.pitch + ' ' + (Array.isArray(c.pitchInches) ? c.pitchInches.join(' / ') : c.pitchInches) + '″',
                  c.widthInches && w.width + ' ' + c.widthInches + '″',
                  c.lieFlat && w.flat,
                  c.bedLengthInches && w.bed + ' ' + c.bedLengthInches + '″',
                  ...(c.amenities ?? []),
                ]
                  .filter(Boolean)
                  .join(comma)}
              </small>
            </div>
          ))}
          <a target="_blank" rel="noreferrer" href={v.seatMap}>
            {w.seatMap}
          </a>
        </div>
      ))}
      <Reference record={fleet} />
    </details>
  );
}

function History({ airframe, directory, go, route }: Shared & { airframe: Airframe }) {
  const { plane: w, tag } = useWords();
  const type = directory.equipment.find((m) => m.id === airframe.aircraftType);
  const date = route.day ?? airframe.checked;
  const age = airframeAge(airframe, date);
  const at = airframeAt(airframe, date);
  const registration = route.day ? at.registration : airframe.registrations.at(-1)?.registration;
  const period = (r: { start?: string; end?: string }) =>
    [r.start && w.since(r.start), r.end && w.before(r.end)].filter(Boolean).join(' · ');
  const operator = (id: string) => (
    <Go go={go} to={{ id }}>
      {titleOf(
        directory.brands.find((b) => b.id === id),
        tag,
      ) ?? id}
    </Go>
  );
  return (
    <>
      <Head
        title={airframe.name ?? registration ?? type?.name ?? airframe.aircraftType}
        mark={
          <Sign>
            <PlaneIcon />
          </Sign>
        }
        note={'MSN ' + airframe.msn}
        wide
        go={go}
        back={{ model: airframe.aircraftType }}
      />
      <section className="guide">
        <Go go={go} to={{ model: airframe.aircraftType }}>
          {type?.name}
        </Go>
        {airframe.livery && <p>{airframe.livery}</p>}
        {airframe.status && (
          <p>
            {w[airframe.status]} · {airframe.checked}
          </p>
        )}
        {airframe.firstFlight && (
          <p>
            {w.first} · {airframe.firstFlight}
          </p>
        )}
        {airframe.delivery && (
          <p>
            {w.delivery} · {airframe.delivery}
          </p>
        )}
        {airframe.manufactureYear && (
          <p>
            {w.built} · {airframe.manufactureYear}
          </p>
        )}
        <label className="frame-date">
          {w.asOf}
          <input
            type="date"
            value={date}
            max={airframe.checked}
            onChange={(e) => {
              if (e.target.validity.valid) go({ ...route, day: e.target.value || undefined });
            }}
          />
        </label>
        {date <= airframe.checked && age !== undefined && <p>{w.age(age)}</p>}
        {at.registration && (
          <p>
            {at.registration} {at.icaoHex}
          </p>
        )}
        {at.operator && <p>{operator(at.operator)}</p>}
        {(!at.registration || !at.operator) && (
          <small>{at.registration ? w.noOperator : at.operator ? w.noRegistration : w.uncertain}</small>
        )}
        <h2>{w.history}</h2>
        {airframe.registrations.map((r, i) => (
          <p key={i}>
            <b>{r.registration}</b> {r.icaoHex} <small>{period(r)}</small>
          </p>
        ))}
        {airframe.operators.map((r, i) => (
          <p key={i}>
            {operator(r.brand)} <small>{period(r)}</small>
          </p>
        ))}
        <Reference record={airframe} />
      </section>
    </>
  );
}

export function AircraftCard(props: Shared) {
  const { route, directory, go } = props;
  const { plane: w, comma, tag, missing } = useWords();
  const asked = useAsked('aircraft', readProfiles);
  const profiles = asked.value;
  const frame = profiles?.airframes.find((f) => f.id === route.airframe);
  if (frame) return <History {...props} airframe={frame} />;
  const type = directory.equipment.find((m) => m.id === route.model);
  const model = type && profiles?.models.find((m) => m.id === type.id);
  const cabins =
    profiles?.fleets
      .filter((f) => f.aircraftType === type?.id)
      .sort((a, b) => Number(b.airline === route.id) - Number(a.airline === route.id)) ?? [];
  const number = new Intl.NumberFormat(tag, { maximumFractionDigits: 3 });
  const dimension = (n: number) => number.format(n) + ' m';
  const codes = [type?.icao, ...(type?.iata ?? [])].filter(Boolean).join(' · ');
  return (
    <>
      <Head
        title={type?.name ?? w.type}
        note={codes}
        wide
        mark={
          <Sign>
            <PlaneIcon />
          </Sign>
        }
        go={go}
        back={route.id ? { id: route.id } : { data: 'files' }}
      />
      {!profiles ? (
        <Waiting {...asked} />
      ) : !type ? (
        <p className="credit">{missing}</p>
      ) : (
        <section className="guide equipment">
          {model && (
            <>
              <a target="_blank" rel="noreferrer" href={'/latest/' + model.views}>
                <img src={'/latest/' + model.views} alt={w.diagram} />
              </a>
              <small>{w.diagram}</small>
              <p>
                {w[model.category]} · {model.engines.count} × {model.engines.models?.join(' / ') ?? model.engines.type}
              </p>
              <p>
                {w.length} {dimension(model.dimensions.lengthM)} · {w.span} {dimension(model.dimensions.wingspanM)} ·{' '}
                {w.height} {dimension(model.dimensions.heightM)}
              </p>
              <p>
                {w.range} {number.format(model.range.value)} {model.range.unit}
                {comma}
                {w.cruise}{' '}
                {model.cruiseSpeed.unit === 'mach'
                  ? 'Mach ' + number.format(model.cruiseSpeed.value)
                  : number.format(model.cruiseSpeed.value) + ' ' + model.cruiseSpeed.unit}
              </p>
              {model.dates?.firstFlight && (
                <p>
                  {w.first} · {model.dates.firstFlight}
                </p>
              )}
              {model.dates?.entryIntoService && (
                <p>
                  {w.service} · {model.dates.entryIntoService}
                </p>
              )}
              <Reference record={model} />
            </>
          )}
          {cabins.length > 0 && (
            <>
              <h2>{w.cabins}</h2>
              <small>{w.caveat}</small>
              {cabins.map((f) => (
                <Cabins key={f.id} directory={directory} go={go} fleet={f} />
              ))}
            </>
          )}
          <Registrations rows={profiles.airframes.filter((r) => r.aircraftType === type.id)} go={go} />
          <p>
            <a href="/latest/catalog/aircraft-types.json" target="_blank" rel="noreferrer">
              {type.manufacturer} · {w.type}
            </a>
          </p>
        </section>
      )}
    </>
  );
}
