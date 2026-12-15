import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadSource } from '../src/load.mjs';
import { createHostMatcher } from '../src/matcher.mjs';
import { domain } from '../src/rules.mjs';

const day = 86_400_000;
const date = (ms) => new Date(ms).toISOString().slice(0, 10);
const byBytes = (a, b) => b.bytes - a.bytes || b.flows - a.flows;
const byFlows = (a, b) => b.flows - a.flows || b.bytes - a.bytes;
const shared = new Set(['amazonaws.com', 'aliyuncs.com', 'cloudfront.net', 'workers.dev', 'pages.dev', 'r2.dev', 'blob.core.windows.net', 'storage.googleapis.com']);
const candidates = [
  ['httpdns', /^(httpdns|dnsapi|doh|ttnet-dig)$/],
  ['ads', /^(ads?|adsdk|adserver|adservice|dynamicad|adtrack)$/],
  ['telemetry', /^(telemetry|metrics|analytics|stats|track|tracker|tracking|collect|collector|beacon|crashlytics|report|log|logs|logging|pingback)$/],
];

export function audit({ from, to, days, hosts }, source) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from || to > 8.64e15 || to - from > 366 * day) {
    throw new Error('Invalid traffic window');
  }
  const dates = new Set();
  for (let ms = from - from % day; ms <= to; ms += day) dates.add(date(ms));
  if (!Array.isArray(days) || days.some((d) => !dates.delete(d)) || !Array.isArray(hosts)) {
    throw new Error('Expected sample dates and host aggregates');
  }

  const lists = source.lists.filter((list) => list.kind !== 'legacy');
  const match = createHostMatcher(lists);
  const reject = new Set(lists.filter((list) => list.policy === 'reject').map((list) => list.path));
  const protectedNames = new Set(JSON.parse(source.protectedText).map(({ host }) => host));
  const owners = new Map(source.catalog.services.flatMap(({ id, domains }) => domains.map((name) => [name, id])));
  const rows = new Map();
  for (const entry of hosts) {
    const { host, rule, blocked, flows, bytes } = entry ?? {};
    if (typeof host !== 'string' || !domain.test(host) || typeof blocked !== 'boolean'
        || !Number.isSafeInteger(flows) || flows < 1 || !Number.isSafeInteger(bytes) || bytes < 0
        || (rule !== null && typeof rule !== 'string')) throw new Error('Invalid host aggregate');
    if (!rows.has(host)) {
      const labels = host.split('.');
      const names = labels.map((_, i) => labels.slice(i).join('.'));
      const name = names.find((value) => owners.has(value));
      rows.set(host, {
        host, service: owners.get(name) ?? null, list: match(host)?.path ?? null,
        bytes: 0, flows: 0, blocked: 0, allowed: 0, finalBytes: 0, finalFlows: 0, routed: false,
        tenant: name !== host && shared.has(name),
        protectedZone: names.some((value) => protectedNames.has(value)),
      });
    }
    const row = rows.get(host);
    row.flows += flows;
    row.bytes += bytes;
    if (blocked) row.blocked += flows;
    // Empty records without a rule can accompany a rejected request.
    else if (rule || bytes) row.allowed += flows;
    if (rule === 'RULE-SET') row.routed = true;
    if (rule === 'FINAL') {
      row.finalFlows += flows;
      row.finalBytes += bytes;
    }
  }

  const all = [...rows.values()];
  const sum = (field) => all.reduce((n, row) => n + row[field], 0);
  const serviceBytes = all.reduce((n, row) => n + (row.service ? row.bytes : 0), 0);
  const bytes = sum('bytes');
  const top = (items, sort = byBytes) => items.toSorted(sort).slice(0, 20);
  const detail = ({ host, service, list, bytes, flows }) => ({ host, service, list, bytes, flows });
  const final = all.filter((row) => row.finalFlows).map((row) => ({
    ...detail(row), flows: row.finalFlows, bytes: row.finalBytes,
  }));
  return {
    window: { from: new Date(from).toISOString(), to: new Date(to).toISOString(), missingDates: [...dates] },
    coverage: {
      hosts: rows.size, flows: sum('flows'), bytes, serviceBytes, unknownBytes: bytes - serviceBytes,
      serviceShare: bytes ? serviceBytes / bytes : 0, finalBytes: sum('finalBytes'), finalFlows: sum('finalFlows'),
      finalBytesWithList: all.reduce((n, row) => n + (row.list ? row.finalBytes : 0), 0),
    },
    unknownNames: top(all.filter((row) => !row.service).map(detail)),
    finalByFlows: top(final, byFlows),
    finalByBytes: top(final),
    routedUncatalogued: top(all.filter((row) => !row.service && (row.list || row.routed)).map(detail)),
    cloudTenants: top(all.filter((row) => row.tenant).map(detail)),
    possibleFalsePositives: top(all.filter((row) => row.blocked && (protectedNames.has(row.host)
      || (row.allowed > 0 && row.list !== 'Apple/iCloudContent.list')))
      .map((row) => ({ ...detail(row), blocked: row.blocked })), byFlows),
    allowedOnRejectList: top(all.filter((row) => reject.has(row.list) && row.allowed > 0)
      .map((row) => ({ ...detail(row), allowed: row.allowed })), byFlows),
    blockCandidates: top(all.flatMap((row) => {
      if (!row.allowed || row.protectedZone || row.blocked || reject.has(row.list)) return [];
      const parts = row.host.split('.').flatMap((label) => [label, ...label.split('-')]);
      const kind = candidates.find(([, pattern]) => parts.some((part) => pattern.test(part)))?.[0];
      return kind ? [{ ...detail(row), kind }] : [];
    }), byFlows),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const data = JSON.parse(readFileSync(0, 'utf8'));
    console.log(JSON.stringify(audit(data, loadSource('source')), null, 2));
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Expected a JSON traffic export' : error.message);
    process.exitCode = 1;
  }
}
