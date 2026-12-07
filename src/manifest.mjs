import { surge } from './targets/surge.mjs';
import { mihomo } from './targets/mihomo.mjs';

const targets = { surge, mihomo };
const json = (value) => JSON.stringify(value, null, 2) + '\n';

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
  files.set('catalog/services.json', json(source.catalog));
  files.set('protected.json', source.protectedText);

  files.set('manifest.json', json({ lists }));
  return files;
}
