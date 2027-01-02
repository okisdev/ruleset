import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isTerritory, readTerritories } from '../directory/territories.ts';
import { type Checks, isDate, namesError } from '../directory/validation.ts';
import type { Institution } from '../formats.ts';
import { localTo } from '../spelling.ts';
import type { Institutions } from './subject.ts';

export const bicCode = /^[A-Z0-9]{4}([A-Z]{2})[A-Z0-9]{2}$/;
const leiCode = /^[A-Z0-9]{20}$/;

/** The table's license asks for these words in every copy, whole or in part. */
export function noticeOf(date: string) {
  const month = new Date(date).toLocaleDateString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return `SWIFT © and database rights ${month}. All rights reserved. This Mapping Table has been developed by SWIFT. Any use of the Mapping Table, in whole or in part, is subject to the BIC/LEI Mapping Table License Agreement as published with the Mapping Table available on GLEIF’s website. The Mapping Table is updated monthly. For the latest BIC information and updates, always refer to www.swift.com/bic .`;
}

/** Every institution code by territory, with the notice of the table they come from. */
export function loadBics(directory: string, checks: Checks): { territories: Institutions; notice?: string } {
  const { fail, keys } = checks;
  const territories: Institutions = new Map();
  const version = join(directory, 'generated/bics.json');
  if (!existsSync(version)) return { territories };
  const { date, notice } = JSON.parse(readFileSync(version, 'utf8'));
  if (!isDate(date)) fail('data/generated/bics.json: needs the date of the table');
  else if (notice !== noticeOf(date)) fail('data/generated/bics.json: needs the notice of its table');
  for (const { region, key: bic, entry, where } of readTerritories<Institution>(
    directory,
    'generated/bics',
    checks,
    isTerritory,
  )) {
    if (bicCode.exec(bic)?.[1].toLowerCase() !== region) fail(`${where}: is not a code of ${region}`);
    if (!keys(entry, ['names', 'lei'], where)) continue;
    const error = namesError(entry.names);
    if (error) fail(`${where}: ${error}`);
    if (!leiCode.test(entry.lei)) fail(`${where}: ${entry.lei} is not an LEI`);
    if (!territories.has(region)) territories.set(region, new Map());
    territories.get(region)!.set(bic, { ...entry, ...localTo(region) });
  }
  return { territories, notice };
}
