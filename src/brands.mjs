import { join } from 'node:path';
import { loadIcons } from './facets/icons.mjs';
import { loadMerchants } from './facets/merchants.mjs';
import { loadPhones } from './facets/phones.mjs';
import { loadStatements } from './facets/statements.mjs';

export function loadBrands(directory, catalog, checks) {
  const { fail } = checks;
  const phones = loadPhones(join(directory, 'phones'), checks);
  const { types, merchants } = loadMerchants(join(directory, 'merchants.json'), checks);
  const statements = loadStatements(join(directory, 'statements.json'), checks);
  const icons = loadIcons(join(directory, 'icons'), checks);

  const services = new Set(catalog.services.map(({ id }) => id));
  const owners = new Set(catalog.owners.map(({ id }) => id));
  for (const [facet, entries, known] of [
    ['phones', phones, [services]],
    ['merchants', merchants, [services]],
    ['statements', statements, [services]],
    ['icons', icons, [services, owners]],
  ]) {
    for (const id of entries.keys()) if (!known.some((ids) => ids.has(id))) fail(`${facet}: no service is called ${id}`);
  }
  for (const { id, domains } of catalog.services) {
    if (!domains.length && !phones.has(id) && !merchants.has(id)) fail(`service ${id}: needs a domain, a phone number or a merchant entry`);
  }

  for (const { id, name, zh, zhHant } of catalog.services) {
    const names = [name, zh, zhHant].map((value) => value.toLowerCase());
    const repeated = merchants.get(id)?.aliases?.find((alias) => names.includes(alias.toLowerCase()));
    if (repeated) fail(`merchant ${id}: ${repeated} is already its name`);
  }

  const written = catalog.services.flatMap(({ id, name, zh, zhHant }) =>
    [name, zh, zhHant, ...(merchants.get(id)?.aliases ?? [])].map((value) => ({ id, value })));
  for (const [id, patterns] of statements) {
    for (const pattern of patterns) {
      const expression = new RegExp(pattern, 'iu');
      const other = written.find((entry) => entry.id !== id && expression.test(entry.value));
      if (other) fail(`statements ${id}: ${pattern} matches ${other.value}, a name of ${other.id}`);
    }
  }

  const withIcon = (entity) => (icons.has(entity.id) ? { ...entity, icon: icons.get(entity.id).path } : entity);
  return {
    icons,
    directory: {
      types,
      owners: catalog.owners.map(withIcon),
      brands: catalog.services.map((service) => withIcon({
        ...service,
        ...merchants.get(service.id),
        ...(statements.has(service.id) ? { statements: statements.get(service.id) } : {}),
        ...(phones.has(service.id) ? { phones: phones.get(service.id) } : {}),
      })),
    },
  };
}
