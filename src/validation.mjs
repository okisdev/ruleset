export const isText = (value) => typeof value === 'string' && value.trim() !== '' && !/[\r\n|]/.test(value);
export const isId = (value) => typeof value === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value);

/** English, Simplified Chinese and Traditional Chinese each have a field. A brand without a Chinese name repeats the one it uses. */
export function nameError({ name, zh, zhHant }) {
  if (![name, zh, zhHant].every(isText)) return 'name, zh and zhHant are each required as one line of text';
  if (/\p{Script=Han}/u.test(name)) return 'name is in English';
  return undefined;
}

export function validation() {
  const errors = [];
  function fail(message) {
    errors.push(message);
  }
  function keys(object, allowed, where) {
    if (typeof object !== 'object' || object === null || Array.isArray(object)) {
      fail(`${where}: must be an object`);
      return false;
    }
    for (const key of Object.keys(object)) {
      if (!allowed.includes(key)) fail(`${where}: unknown key ${key}`);
    }
    return true;
  }
  function finish() {
    if (errors.length) throw new Error(errors.join('\n'));
  }
  return { fail, keys, finish };
}

export function isOfficialSource(value) {
  return typeof value === 'string' && URL.canParse(value) && new URL(value).protocol === 'https:';
}
