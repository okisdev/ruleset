import type { Brand } from '../formats.ts';
import { textsOf } from '../languages.ts';
import type { Checks } from './validation.ts';

function patternError(pattern: unknown) {
  if (typeof pattern !== 'string' || !/^.+$/.test(pattern)) return 'a pattern is one line of text';
  try {
    if (new RegExp(pattern, 'iu').test('')) return `${pattern} matches anything`;
  } catch {
    return `${pattern} is not a regular expression`;
  }
}

/** A pattern of one brand must not match a name of another. */
export function checkStatements(brands: Pick<Brand, 'id' | 'names' | 'aliases' | 'statements'>[], { fail }: Checks) {
  const written = brands.flatMap(({ id, names, aliases = [] }) =>
    [...new Set([...textsOf({ names }), ...aliases])].map((value) => ({ id, value })),
  );
  for (const { id, statements } of brands) {
    if (statements === undefined) continue;
    if (!Array.isArray(statements) || !statements.length) {
      fail(`statements ${id}: must be a non empty array`);
      continue;
    }
    for (const pattern of statements) {
      const error = patternError(pattern);
      if (error) {
        fail(`statements ${id}: ${error}`);
        continue;
      }
      const expression = new RegExp(pattern, 'iu');
      const other = written.find((entry) => entry.id !== id && expression.test(entry.value));
      if (other) fail(`statements ${id}: ${pattern} matches ${other.value}, a name of ${other.id}`);
    }
  }
}
