import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { audit } from '../scripts/audit.mjs';
import { loadSource } from '../src/load.mjs';

const source = loadSource('source');
const window = { from: 0, to: 172800000, days: ['1970-01-01', '1970-01-03'] };
const row = (host, extra = {}) => ({ host, rule: 'FINAL', blocked: false, flows: 1, bytes: 100, ...extra });
const run = (...hosts) => audit({ ...window, hosts }, source);

test('counts service coverage separately from observed FINAL and current routing', () => {
  const report = run(
    row('releases.hashicorp.com', { bytes: 400 }),
    row('releases.hashicorp.com', { rule: 'RULE-SET', bytes: 600 }),
    row('linear.app', { flows: 5 }),
    row('unknown.example.org', { rule: 'RULE-SET' }),
    row('unclassified.example.org', { rule: null, bytes: 0 }),
  );
  assert.deepEqual(report.window.missingDates, ['1970-01-02']);
  assert.equal(report.coverage.bytes, 1200);
  assert.equal(report.coverage.serviceBytes, 1100);
  assert.equal(report.coverage.finalBytes, 500);
  assert.equal(report.coverage.finalBytesWithList, 400);
  assert.deepEqual(report.finalByBytes.map((r) => r.bytes), [400, 100]);
  assert.deepEqual(report.finalByFlows.map((r) => r.flows), [5, 1]);
  assert.equal(report.finalByBytes[0].list, 'Registries/Registries.list');
  assert.deepEqual(report.routedUncatalogued.map((r) => r.host), ['unknown.example.org']);
  assert.deepEqual(report.unknownNames.map((r) => r.host), ['unknown.example.org', 'unclassified.example.org']);
});

test('uses the longest service domain and leaves unrelated tenants with the cloud provider', () => {
  const report = run(...[
    'notary-submissions-prod.s3-accelerate.amazonaws.com', 'another.s3-accelerate.amazonaws.com',
    'petkit-cloud-storage-7-prod-sg.oss-ap-southeast-1.aliyuncs.com', 'other.oss-ap-southeast-1.aliyuncs.com',
    'updates.cdn-apple.com', 'iosapps.itunes.apple.com', 'developer.apple.com', 'edge.icloud-content.com',
  ].map((host) => row(host)));
  assert.deepEqual(report.finalByBytes.map((r) => r.service), [
    'apple-notarization', 'aws', 'petkit', 'aliyun', 'apple-software-update', 'app-store', 'apple-developer', 'icloud-content',
  ]);
  assert.deepEqual(report.cloudTenants.map((r) => r.service), ['aws', 'aliyun']);
});

test('reviews denied flows even with zero bytes and skips empty companion records and the iCloud guard', () => {
  const blocked = { bytes: 0, blocked: true, rule: 'RULE-SET' };
  const report = run(
    row('status-ipv6.jpush.cn', blocked),
    row('both.example.com', blocked), row('both.example.com'),
    row('edge.icloud-content.com', blocked), row('edge.icloud-content.com'),
    row('g.cn.miaozhen.com', blocked), row('g.cn.miaozhen.com', { bytes: 0, rule: null }),
    row('tdsdk.cpatrk.net'), row('ttnet-doh.feishu.cn'), row('dynamicad.kfc.com.cn'),
    row('metrics.d.meituan.net'), row('track.lc.quark.cn', blocked),
  );
  assert.deepEqual(report.possibleFalsePositives.map((r) => r.host), ['both.example.com', 'status-ipv6.jpush.cn']);
  assert.deepEqual(report.allowedOnRejectList.map((r) => r.host), ['tdsdk.cpatrk.net']);
  assert.deepEqual(report.blockCandidates.map((r) => r.kind), ['httpdns', 'ads']);
});

test('rejects invalid inputs and reports empty windows over stdin', () => {
  assert.throws(() => run(row('invalid host')), /Invalid host/);
  assert.throws(() => run(row('invalid.org', { bytes: -1 })), /Invalid host/);
  assert.throws(() => audit({ ...window, to: -1 }, source), /Invalid traffic window/);
  const output = execFileSync(process.execPath, ['scripts/audit.mjs'], {
    input: JSON.stringify({ ...window, hosts: [], days: [] }), encoding: 'utf8',
  });
  const result = JSON.parse(output);
  assert.equal(result.coverage.serviceShare, 0);
  assert.equal(result.window.missingDates.length, 3);
});
