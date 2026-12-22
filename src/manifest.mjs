import { renderContacts } from './contacts.mjs';
import { surge } from './targets/surge.mjs';
import { mihomo } from './targets/mihomo.mjs';

const targets = { surge, mihomo };
const json = (value) => JSON.stringify(value, null, 2) + '\n';

/** The catalog states a Chinese name only where it differs from the English one. */
const catalogEntry = ({ zh, zhHant, id, name, ...rest }) => ({ id, name, ...(zh !== name ? { zh } : {}), ...rest });

export function buildArtifacts(source) {
  const files = new Map();
  const lists = [];
  for (const list of source.lists) {
    const { path, title, policy, sni } = list;
    const entry = { path, title, policy, sni };
    if (list.kind === 'region') {
      entry.region = list.region;
      entry.subcategory = list.subcategory;
    }
    for (const [name, target] of Object.entries(targets)) {
      entry[name] = target.path(list);
      files.set(entry[name], target.render(list));
    }
    if (list.kind !== 'legacy') lists.push(entry);
  }
  const { owners, subcategories, services } = source.catalog;
  files.set('catalog/services.json', json({
    owners: owners.map(catalogEntry),
    subcategories,
    services: services.filter(({ domains }) => domains.length).map(catalogEntry),
  }));
  files.set('catalog/brands.json', json(source.brands.directory));
  for (const { path, content } of source.brands.icons.values()) files.set(path, content);
  for (const [path, content] of renderContacts(source.brands)) files.set(path, content);
  files.set('protected.json', source.protectedText);

  files.set('manifest.json', json({ lists }));
  return files;
}
