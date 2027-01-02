import assert from 'node:assert/strict';
import test from 'node:test';
import { loadSource } from '../src/load.ts';
import { kilometers } from '../src/distance.ts';
import { textsOf } from '../src/languages.ts';
import { isCalledLike } from '../src/organizations.ts';
import { data } from '../src/paths.ts';
import { chineseOf, entryOf, itemOf, kinds, type Known, type Registered } from '../src/refresh/organizations.ts';

const classes = new Set(['Q3918']);
const record = (own: Partial<Registered> = {}): Registered => ({
  id: 'https://ror.org/012345678',
  status: 'active',
  types: ['education'],
  established: 1900,
  domains: ['example.edu'],
  names: [{ value: 'Example Academy', lang: 'en', types: ['label', 'ror_display'] }],
  links: [{ type: 'website', value: 'http://www.example.edu/' }],
  external_ids: [{ type: 'wikidata', preferred: null, all: ['Q1', 'Q2'] }],
  locations: [{ geonames_details: { country_code: 'JP', lat: 35.6895, lng: 139.69171, name: 'Tokyo' } }],
  ...own,
});
const known = (own: Partial<Known> = {}): Known => ({ classes: ['Q3918'], labels: {}, links: 3, ...own });
const read = (own?: Partial<Registered>, about?: Known) => entryOf(record(own), about, kinds.universities, classes);

test('Wikidata tells what is a university, and the name does when it does not know', () => {
  assert.equal(itemOf(record()), 'Q1');
  assert.ok(read({}, known()));
  assert.equal(read({}, known({ classes: ['Q9826'] })), undefined);
  assert.equal(read(), undefined);
  const called = (value: string) => read({ names: [{ value, lang: 'en', types: ['label', 'ror_display'] }] });
  assert.ok(called('Example University'));
  assert.equal(called('Example University Hospital'), undefined);
  assert.equal(called('University Research Institute for Examples'), undefined);
});

test('one that closed stays out', () => {
  assert.equal(read({ status: 'inactive' }, known()), undefined);
  assert.equal(read({}, known({ gone: true })), undefined);
});

test('a position far from its city is not believed', () => {
  assert.deepEqual(read({}, known({ position: [139.76, 35.71] }))!.entry.position, [139.76, 35.71]);
  const { entry } = read({}, known({ position: [2.35, 48.86] }))!;
  assert.deepEqual([entry.position, entry.near], [[139.6917, 35.6895], true]);
});

test('a local name is one of the territory, and a host below a domain adds nothing', () => {
  const names = [
    { value: 'Example University', lang: 'en', types: ['label', 'ror_display'] },
    { value: 'Universidad de Ejemplo', lang: 'es', types: ['label'] },
    { value: 'れいだいがく', lang: 'ja', types: ['label'] },
    { value: 'EU', lang: null, types: ['acronym'] },
  ];
  const { entry } = read({ names, domains: ['example.edu', 'web.example.edu'] }, known())!;
  assert.deepEqual(entry.names, { en: 'Example University', ja: 'れいだいがく' });
  assert.deepEqual(entry.aliases, ['EU']);
  assert.deepEqual(entry.domains, ['example.edu']);
  assert.equal(entry.url, 'https://www.example.edu/');
});

test('each Chinese script comes from the other when only one is known', () => {
  const none = { names: [] };
  assert.deepEqual(chineseOf(none, { zh: '香港大學' }, 'hk'), { 'zh-Hans': '香港大学', 'zh-Hant': '香港大學' });
  assert.deepEqual(chineseOf(none, { 'zh-hans': '清华大学' }, 'cn'), { 'zh-Hans': '清华大学', 'zh-Hant': '清華大學' });
  assert.deepEqual(chineseOf(none, { zh: 'MIT' }, 'us'), {});
});

const { organizations, subjects } = loadSource(data);

test('every university and hospital is near a city of its territory', () => {
  const cities = Map.groupBy(subjects.cities, ({ region }) => region);
  const far = organizations.universities.all.filter(
    ({ region, position }) => !(cities.get(region) ?? []).some((city) => kilometers(city.position, position) < 400),
  );
  assert.deepEqual(
    far.map(({ id, names }) => `${id} ${names.en}`),
    [],
  );
});

test('the best known come first', () => {
  const first = (region: string) =>
    organizations.universities.places
      .get(region)!
      .slice(0, 12)
      .map(({ names }) => names.en);
  assert.ok(first('hk').includes('University of Hong Kong'));
  assert.ok(first('gb').includes('University of Oxford'));
  assert.ok(first('cn').includes('Peking University'));
});

test('a hospital for animals is none', () => {
  const { hospitals } = organizations;
  assert.ok(hospitals.all.length > 9000);
  assert.deepEqual(
    hospitals.all.filter((hospital) => textsOf(hospital).some((text) => /veterinar/i.test(text))),
    [],
  );
});

test('a domain of a group stands for none of its hospitals', () => {
  assert.ok(isCalledLike({ names: { en: 'Mount Sinai' } }, ['Mount Sinai Hospital']));
  assert.ok(!isCalledLike({ names: { en: 'Mayo Clinic' } }, ['Mayo Clinic in Florida']));
  assert.ok(!isCalledLike({ names: { en: 'Hospital Authority' } }, ['Queen Elizabeth Hospital', 'QEH']));
  const { hospitals, universities } = organizations;
  const named = hospitals.places.get('hk')!.find(({ names }) => names.en === 'Queen Elizabeth Hospital')!;
  assert.deepEqual([named.brand, named.domains], [undefined, undefined]);
  assert.equal(universities.all.find(({ names }) => names.en === 'New York University')!.brand, 'nyu');
});
