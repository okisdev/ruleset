import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isOfficialSource } from '../validation.mjs';

const fileName = /^([a-z0-9]+(?:-[a-z0-9]+)*)(?:(?:\.mono)?\.(svg)|\.(png))$/;
const active = /<(script|foreignObject|image|iframe|animate|set|a)\b|\son\w+\s*=|<!(DOCTYPE|ENTITY)|@import|url\(\s*['"]?(?!#)|href\s*=\s*['"](?!#)/i;
const signature = Buffer.from('89504e470d0a1a0a', 'hex');
const largest = 256;
const settings = new Set(['shared.json', 'sources.json']);

function svgError(svg) {
  if (!/<svg\b[^>]*\bviewBox=/.test(svg)) return 'must be an svg with a viewBox';
  if (active.test(svg)) return 'scripts, embedded images and outside references are not allowed';
}

function pngError(png) {
  if (png.length < 24 || !png.subarray(0, 8).equals(signature)) return 'must be a png';
  if (Math.max(png.readUInt32BE(16), png.readUInt32BE(20)) > largest) return `must be at most ${largest} pixels on each side`;
}

export function loadIcons(directory, { fail }) {
  const read = (file) => JSON.parse(readFileSync(join(directory, file), 'utf8'));
  const icons = new Map();
  const raster = new Set();
  for (const file of readdirSync(directory).sort()) {
    if (settings.has(file)) continue;
    const [, id, svg] = fileName.exec(file) ?? [];
    if (id === undefined) {
      fail(`source/icons/${file}: must be named <id>.svg, <id>.mono.svg or <id>.png`);
      continue;
    }
    if (icons.has(id)) fail(`source/icons/${file}: ${id} has two icons`);
    const content = readFileSync(join(directory, file), svg ? 'utf8' : undefined);
    const error = svg ? svgError(content) : pngError(content);
    if (error) fail(`source/icons/${file}: ${error}`);
    if (!svg) raster.add(id);
    icons.set(id, { path: `icons/${file}`, content });
  }
  const sources = read('sources.json');
  for (const id of raster) if (!isOfficialSource(sources[id])) fail(`source/icons/sources.json: ${id} needs an https source`);
  for (const id of Object.keys(sources)) if (!raster.has(id)) fail(`source/icons/sources.json: ${id} has no png`);
  const own = new Set(icons.keys());
  for (const [id, from] of Object.entries(read('shared.json'))) {
    if (own.has(id)) fail(`source/icons/shared.json: ${id} has its own icon`);
    if (!own.has(from)) fail(`source/icons/shared.json: ${from} has no icon`);
    else icons.set(id, icons.get(from));
  }
  return icons;
}
