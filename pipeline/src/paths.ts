import { fileURLToPath } from 'node:url';

const folder = (name: string) => fileURLToPath(new URL(`../../${name}`, import.meta.url));

export const data = folder('data');
/** Everything under `/latest/`. */
export const published = folder('dist/latest');
/** What the page loads, next to the published files. */
export const page = folder('dist/page.json');
/** What the Worker may ask the live feeds for. */
export const live = folder('dist/live.json');
/** Downloads that a digest in `data/` pins. */
export const cache = folder('.cache');
