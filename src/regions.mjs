import { isIP } from 'node:net';

const codes = new Set(`
ad ae af ag ai al am ao aq ar as at au aw ax az
ba bb bd be bf bg bh bi bj bl bm bn bo bq br bs bt bv bw by bz
ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz
de dj dk dm do dz ec ee eg eh er es et fi fj fk fm fo fr
ga gb gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy
hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp
ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly
ma mc md me mf mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz
na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw py
qa re ro rs ru rw sa sb sc sd se sg sh si sj sk sl sm sn so sr ss st sv sx sy sz
tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ua ug um us uy uz
va vc ve vg vi vn vu wf ws ye yt za zm zw
`.trim().split(/\s+/));

const names = new Map(Object.entries({
  au: 'Australia', ca: 'Canada', cn: 'China', gb: 'United Kingdom', hk: 'Hong Kong',
  jp: 'Japan', kr: 'South Korea', mo: 'Macao', sg: 'Singapore', tw: 'Taiwan', us: 'United States',
}));

export const isRegion = (code) => codes.has(code);
export const regionName = (code) => names.get(code) ?? code.toUpperCase();

const domainTypes = ['DOMAIN', 'DOMAIN-SUFFIX', 'DOMAIN-WILDCARD'];
const ipWidths = new Map([['IP-CIDR', 32], ['IP-CIDR6', 128]]);

function parseCidr(type, value = '') {
  const width = ipWidths.get(type);
  const [address, length, ...extra] = value.split('/');
  const prefix = Number(length);
  if (extra.length || !/^(0|[1-9]\d*)$/.test(length) || prefix > width) return;
  if (isIP(address) !== (width === 32 ? 4 : 6)) return;

  let bits;
  if (width === 32) {
    bits = address.split('.').reduce((bits, octet) => (bits << 8n) | BigInt(octet), 0n);
  } else {
    if (URL.parse(`http://[${address}]`)?.hostname !== `[${address}]`) return;
    const [head, tail] = address.split('::');
    const leading = head ? head.split(':') : [];
    const trailing = tail ? tail.split(':') : [];
    const groups = [...leading, ...Array(8 - leading.length - trailing.length).fill('0'), ...trailing];
    bits = BigInt(`0x${groups.map((group) => group.padStart(4, '0')).join('')}`);
  }
  const hostBits = BigInt(width - prefix);
  const network = bits >> hostBits;
  if ((network << hostBits) === bits) return { prefix, network };
}

export function regionRuleError(rule) {
  if (typeof rule !== 'string') return;
  const [type, value] = rule.split(',');
  if (domainTypes.includes(type)) return;
  if (!ipWidths.has(type)) return `${type} is not allowed in routes. Use ${[...domainTypes, ...ipWidths.keys()].join(', ')}`;
  if (!parseCidr(type, value)) return `${rule} must use a canonical CIDR`;
}

function globStates(patterns) {
  const states = new Set();
  for (let pattern of patterns) {
    while (!states.has(pattern)) {
      states.add(pattern);
      if (!pattern.startsWith('*')) break;
      pattern = pattern.slice(1);
    }
  }
  return states;
}

function globStep(states, char) {
  const next = [];
  for (const pattern of states) {
    const token = pattern[0];
    if (token === '*') next.push(pattern);
    else if (token === '?' || token === char) next.push(pattern.slice(1));
  }
  return globStates(next);
}

function globCovers(broader, narrower) {
  // All characters absent from both patterns have the same transitions.
  const alphabet = new Set([...broader.join(''), ...narrower.join(''), null]);
  alphabet.delete('*');
  alphabet.delete('?');
  const pending = [[globStates(broader), globStates(narrower)]];
  const seen = new Set();
  while (pending.length) {
    const [wide, narrow] = pending.pop();
    if (narrow.has('') && !wide.has('')) return false;
    const key = JSON.stringify([[...wide].sort(), [...narrow].sort()]);
    if (seen.has(key)) continue;
    seen.add(key);
    for (const char of alphabet) {
      const next = globStep(narrow, char);
      if (next.size) pending.push([globStep(wide, char), next]);
    }
  }
  return true;
}

function domainPatterns({ type, value }) {
  return type === 'DOMAIN-SUFFIX' ? [value, `*.${value}`] : [value];
}

function covers(broader, narrower) {
  if (broader.cidr || narrower.cidr) {
    if (broader.type !== narrower.type) return false;
    const wide = broader.cidr;
    const narrow = narrower.cidr;
    return narrow.prefix >= wide.prefix && (narrow.network >> BigInt(narrow.prefix - wide.prefix)) === wide.network;
  }
  if (broader.type === 'DOMAIN') return narrower.type === 'DOMAIN' && broader.value === narrower.value;
  if (broader.type === 'DOMAIN-SUFFIX' && narrower.type !== 'DOMAIN-WILDCARD') {
    return narrower.value === broader.value || narrower.value.endsWith(`.${broader.value}`);
  }
  return globCovers(domainPatterns(broader), domainPatterns(narrower));
}

export function orderRegionLists(lists) {
  const pending = [...lists.values()].sort((a, b) => {
    const left = a.region ?? '';
    const right = b.region ?? '';
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const prerequisites = new Map();
  const direct = lists.get(null);
  const rules = new Map();
  for (const list of pending) {
    prerequisites.set(list, new Set(direct && list !== direct ? [direct] : []));
    rules.set(list, [...list.rules].map((rule) => {
      const [type, value] = rule.split(',');
      return { rule, type, value, cidr: ipWidths.has(type) ? parseCidr(type, value) : undefined };
    }));
  }
  for (const broader of pending) {
    for (const narrower of pending) {
      if (broader === narrower) continue;
      const covering = rules.get(broader).find((wide) => rules.get(narrower).some((narrow) => covers(wide, narrow)));
      if (!covering) continue;
      if (broader === direct) throw new Error(`${narrower.path} must precede the direct list ${direct.path} because of ${covering.rule}`);
      prerequisites.get(broader).add(narrower);
    }
  }
  const ordered = [];
  while (pending.length) {
    const index = pending.findIndex((list) => prerequisites.get(list).size === 0);
    if (index < 0) throw new Error(`Region list order has a cycle among ${pending.map((list) => list.path).join(', ')}`);
    const [next] = pending.splice(index, 1);
    ordered.push(next);
    for (const list of pending) prerequisites.get(list).delete(next);
  }
  return ordered;
}
