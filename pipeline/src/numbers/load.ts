import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { callingCodes } from '../directory/phones.ts';
import { type Checks, pairError } from '../directory/validation.ts';
import type { Carrier, Named, NumberChunk } from '../formats.ts';
import { titleOf } from '../languages.ts';

/** What `generated/numbers/` holds for a calling code, before the cities and brands of the directory are matched. */
export interface RawNumbers extends Pick<NumberChunk, 'prefixes'> {
  places: Named[];
  carriers: Named[];
}
/** The start of a number and who and where it belongs to, in the order of the digits. */
export interface NumberStart {
  digits: string;
  region?: string;
  place?: Named;
  carrier?: Named;
}
export interface Numbers {
  starts: Map<string, NumberStart[]>;
  /** The brand behind the name that the source gives a carrier, by territory. */
  brands: Map<string, string>;
}

/** How many digits after the calling code tell the territories that share it apart: an area code of North America, or a group of the others. */
const telling = (code: string) => code.length + (code === '1' ? 3 : 4);
const endings = ['2345678', '0123456', '5550123'];

/** The territory that every number with these first digits belongs to, by the numbering plans. */
export function territoryReader() {
  const codes = callingCodes();
  const known = new Map<string, string | undefined>();
  const planOf = (digits: string, code: string): Set<string> => {
    if (digits.length < telling(code))
      return new Set(Array.from({ length: 10 }, (_, digit) => [...planOf(`${digits}${digit}`, code)]).flat());
    return new Set(
      endings.flatMap((ending) =>
        [7, 6, 5, 4].flatMap((length) => {
          const parsed = parsePhoneNumberFromString(`+${digits}${ending.slice(0, length)}`);
          return parsed?.isValid() && parsed.country ? [parsed.country.toLowerCase()] : [];
        }),
      ),
    );
  };
  return (digits: string): string | undefined => {
    const sharing = codes.filter(({ code }) => digits.startsWith(code));
    if (sharing.length < 2) return sharing[0]?.region;
    const { code } = sharing[0];
    const start = digits.slice(0, telling(code));
    if (!known.has(start)) {
      const found = [...planOf(start, code)];
      known.set(start, found.length === 1 ? found[0] : undefined);
    }
    return known.get(start);
  };
}

export const carrierKey = (region: string, name: string) => `${region} ${name}`;

export function loadNumbers(directory: string, carriers: Carrier[], checks: Checks): Numbers {
  const { fail } = checks;
  const starts: Numbers['starts'] = new Map();
  const brands: Numbers['brands'] = new Map();
  const folder = join(directory, 'generated/numbers');
  if (!existsSync(folder)) return { starts, brands };
  const territoryOf = territoryReader();
  const seen = new Set<string>();
  for (const file of readdirSync(folder)) {
    const code = file.slice(0, -'.json'.length);
    const { places, carriers: names, prefixes }: RawNumbers = JSON.parse(readFileSync(join(folder, file), 'utf8'));
    for (const written of [...places, ...names]) {
      const error = pairError(written.names);
      if (error) fail(`numbers ${code}: ${titleOf(written, 'en')}: ${error}`);
    }
    const listed = Object.entries(prefixes).map(([digits, [place, carrier]]): NumberStart => {
      if (!digits.startsWith(code) || !/^\d+$/.test(digits))
        fail(`numbers ${code}: ${digits} is not a start of its own`);
      if ((place !== null && !places[place]) || (carrier !== null && !names[carrier]))
        fail(`numbers ${code}: ${digits} names nothing`);
      const region = territoryOf(digits);
      if (region && carrier !== null) seen.add(carrierKey(region, titleOf(names[carrier], 'en')));
      return {
        digits,
        ...(region ? { region } : {}),
        ...(place === null ? {} : { place: places[place] }),
        ...(carrier === null ? {} : { carrier: names[carrier] }),
      };
    });
    starts.set(
      code,
      listed.sort((a, b) => (a.digits < b.digits ? -1 : 1)),
    );
  }
  const run = new Set(carriers.map(({ id, region }) => `${region} ${id}`));
  const named: Record<string, Record<string, string>> = JSON.parse(
    readFileSync(join(directory, 'number-carriers.json'), 'utf8'),
  );
  for (const [region, entries] of Object.entries(named))
    for (const [name, brand] of Object.entries(entries)) {
      const key = carrierKey(region, name);
      if (!seen.has(key)) fail(`number-carriers ${region}: no number was given to ${name}`);
      if (!run.has(`${region} ${brand}`)) fail(`number-carriers ${region}: ${brand} is no carrier there`);
      brands.set(key, brand);
    }
  return { starts, brands };
}
