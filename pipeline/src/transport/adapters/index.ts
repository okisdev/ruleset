import type { Adapter } from './common.ts';
import { cr } from './cr.ts';
import { gtfs } from './gtfs.ts';
import { list } from './list.ts';
import { lta } from './lta.ts';
import { mlit } from './mlit.ts';
import { mtr } from './mtr.ts';

export const adapters: Record<string, Adapter> = { cr, gtfs, list, lta, mlit, mtr };
/** Adapters whose source is kept by hand next to the manifest. */
export const handKept: ReadonlySet<string> = new Set(['list']);
