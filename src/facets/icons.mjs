import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const fileName = /^([a-z0-9]+(?:-[a-z0-9]+)*)(\.mono)?\.svg$/;
const active = /<(script|foreignObject|image|iframe|animate|set|a)\b|\son\w+\s*=|<!(DOCTYPE|ENTITY)|@import|url\(\s*['"]?(?!#)|href\s*=\s*['"](?!#)/i;

export function loadIcons(directory, { fail }) {
  const icons = new Map();
  for (const file of readdirSync(directory).sort()) {
    if (file === 'shared.json') continue;
    const id = fileName.exec(file)?.[1];
    if (id === undefined) {
      fail(`source/icons/${file}: must be named <id>.svg or <id>.mono.svg`);
      continue;
    }
    if (icons.has(id)) fail(`source/icons/${file}: ${id} has two icons`);
    const svg = readFileSync(join(directory, file), 'utf8');
    if (!/<svg\b[^>]*\bviewBox=/.test(svg)) fail(`source/icons/${file}: must be an svg with a viewBox`);
    if (active.test(svg)) fail(`source/icons/${file}: scripts, embedded images and outside references are not allowed`);
    icons.set(id, { path: `icons/${file}`, svg });
  }
  const shared = Object.entries(JSON.parse(readFileSync(join(directory, 'shared.json'), 'utf8')));
  const own = new Set(icons.keys());
  for (const [id, from] of shared) {
    if (own.has(id)) fail(`source/icons/shared.json: ${id} has its own icon`);
    if (!own.has(from)) fail(`source/icons/shared.json: ${from} has no icon`);
    else icons.set(id, icons.get(from));
  }
  return icons;
}
