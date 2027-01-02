import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { staleFiles, writeFiles } from '../src/build.ts';
import { loadSource } from '../src/load.ts';
import { data as source } from '../src/paths.ts';
import { buildArtifacts } from '../src/publish/artifacts.ts';
import { createHostMatcher } from '../src/routing/matcher.ts';
import { targetRule } from '../src/routing/rules.ts';
import { empty, load } from './sample.ts';

const fixture = mkdtempSync(join(tmpdir(), 'atlas-'));
const dist = join(fixture, 'dist');
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));

before(() => {
  writeFiles(dist, buildArtifacts(loadSource(source)));
});
after(() => rmSync(fixture, { recursive: true, force: true }));

test('a build leaves exactly its own files and a check names the others', () => {
  const directory = join(fixture, 'output');
  writeFiles(
    directory,
    new Map([
      ['a/old.txt', 'old'],
      ['same.txt', 'same'],
    ]),
  );
  const files = new Map([
    ['same.txt', 'same'],
    ['a/new.txt', 'new'],
  ]);
  assert.deepEqual(staleFiles(directory, files), ['a/new.txt', 'a/old.txt']);
  writeFiles(directory, files);
  assert.deepEqual(staleFiles(directory, files), []);
  assert.ok(!existsSync(join(directory, 'a/old.txt')));
});

function sourceLists() {
  const definitions = json(join(source, 'routing/lists.json'));
  const groups = new Map<string, string>(
    definitions
      .filter(({ kind }) => kind === 'region')
      .map(({ subcategory, path }) => [subcategory, path.slice(0, -5)]),
  );
  const rules = new Map<string, string[]>(
    definitions.filter(({ kind }) => kind !== 'region').map(({ path }) => [path, []]),
  );
  for (const file of readdirSync(join(source, 'routing/services')).sort()) {
    const service = json(join(source, 'routing/services', file));
    const destinations = Object.entries<any[]>(service.lists ?? {});
    if (service.routes) {
      const region = service.exit === 'direct' ? 'Direct' : service.region.toUpperCase();
      const path = `${groups.get(service.subcategory)}/${region}.list`;
      if (!rules.has(path)) rules.set(path, []);
      destinations.push([path, service.routes]);
    }
    for (const [path, blocks] of destinations) {
      rules.get(path)!.push(...blocks.flatMap((block) => block.rules ?? block));
    }
  }
  for (const { path, blocks } of definitions) {
    if (blocks)
      rules.get(path)!.push(
        ...blocks.flatMap(
          (block) =>
            block.rules ??
            readFileSync(join(source, 'generated/networks', `${block.networks}.txt`), 'utf8')
              .trimEnd()
              .split('\n')
              .map((network) => `${network.includes(':') ? 'IP-CIDR6' : 'IP-CIDR'},${network},no-resolve`),
        ),
      );
  }
  const order = new Map<string, number>(
    json(join(dist, 'manifest.json')).lists.map(({ path }, index) => [path, index]),
  );
  return [...rules].sort(([a], [b]) => order.get(a)! - order.get(b)!).map(([path, rules]) => ({ path, rules }));
}

function parseRules(target, content: string, path): string[] {
  const rules = content.split('\n').filter((line) => line !== '' && !line.startsWith('#'));
  if (target === 'surge') return rules;
  assert.equal(rules.shift(), 'payload:', path);
  return rules.map((line) => {
    assert.match(line, /^  - "/, path);
    return JSON.parse(line.slice(4));
  });
}

function parseLists(target, read = (path) => readFileSync(join(dist, path), 'utf8')) {
  return JSON.parse(read('manifest.json')).lists.map((entry) => ({
    path: entry.path,
    rules: parseRules(target, read(entry[target]), entry.path),
  }));
}

test('manifest contains each list in source order with both target paths', () => {
  const manifest = json(join(dist, 'manifest.json'));
  const generated = {
    streaming: [
      {
        path: 'Streaming/HK.list',
        title: 'Region-locked streaming in Hong Kong',
        policy: 'region',
        sni: false,
        region: 'hk',
        subcategory: 'streaming',
        surge: 'surge/Streaming/HK.list',
        mihomo: 'mihomo/Streaming/HK.yaml',
      },
      {
        path: 'Streaming/TW.list',
        title: 'Region-locked streaming in Taiwan',
        policy: 'region',
        sni: false,
        region: 'tw',
        subcategory: 'streaming',
        surge: 'surge/Streaming/TW.list',
        mihomo: 'mihomo/Streaming/TW.yaml',
      },
      {
        path: 'Streaming/US.list',
        title: 'Region-locked streaming in United States',
        policy: 'region',
        sni: false,
        region: 'us',
        subcategory: 'streaming',
        surge: 'surge/Streaming/US.list',
        mihomo: 'mihomo/Streaming/US.yaml',
      },
    ],
    broker: [
      {
        path: 'Broker/HK.list',
        title: 'Brokerages in Hong Kong',
        policy: 'region',
        sni: false,
        region: 'hk',
        subcategory: 'broker',
        surge: 'surge/Broker/HK.list',
        mihomo: 'mihomo/Broker/HK.yaml',
      },
    ],
    bank: [
      {
        path: 'Bank/Direct.list',
        title: 'Banks, direct',
        policy: 'direct',
        sni: false,
        region: null,
        subcategory: 'bank',
        surge: 'surge/Bank/Direct.list',
        mihomo: 'mihomo/Bank/Direct.yaml',
      },
      {
        path: 'Bank/GB.list',
        title: 'Banks in United Kingdom',
        policy: 'region',
        sni: false,
        region: 'gb',
        subcategory: 'bank',
        surge: 'surge/Bank/GB.list',
        mihomo: 'mihomo/Bank/GB.yaml',
      },
      {
        path: 'Bank/HK.list',
        title: 'Banks in Hong Kong',
        policy: 'region',
        sni: false,
        region: 'hk',
        subcategory: 'bank',
        surge: 'surge/Bank/HK.list',
        mihomo: 'mihomo/Bank/HK.yaml',
      },
      {
        path: 'Bank/CN.list',
        title: 'Banks in China',
        policy: 'region',
        sni: false,
        region: 'cn',
        subcategory: 'bank',
        surge: 'surge/Bank/CN.list',
        mihomo: 'mihomo/Bank/CN.yaml',
      },
      {
        path: 'Bank/US.list',
        title: 'Banks in United States',
        policy: 'region',
        sni: false,
        region: 'us',
        subcategory: 'bank',
        surge: 'surge/Bank/US.list',
        mihomo: 'mihomo/Bank/US.yaml',
      },
    ],
    payment: [
      {
        path: 'Payment/CN.list',
        title: 'Payments in China',
        policy: 'region',
        sni: false,
        region: 'cn',
        subcategory: 'payment',
        surge: 'surge/Payment/CN.list',
        mihomo: 'mihomo/Payment/CN.yaml',
      },
      {
        path: 'Payment/HK.list',
        title: 'Payments in Hong Kong',
        policy: 'region',
        sni: false,
        region: 'hk',
        subcategory: 'payment',
        surge: 'surge/Payment/HK.list',
        mihomo: 'mihomo/Payment/HK.yaml',
      },
    ],
  };
  const expected = json(join(source, 'routing/lists.json')).flatMap(
    ({ path, title, kind, subcategory, policy, sni = false }) =>
      kind === 'region'
        ? generated[subcategory]
        : [
            {
              path,
              title,
              policy,
              sni,
              surge: 'surge/' + path,
              mihomo: 'mihomo/' + path.slice(0, -5) + '.yaml',
            },
          ],
  );
  assert.deepEqual(manifest, { lists: expected });
  assert.deepEqual(readFileSync(join(source, 'routing/protected.json')), readFileSync(join(dist, 'protected.json')));
});

for (const target of ['surge', 'mihomo']) {
  test(`${target} round-trips every source rule in order`, () => {
    assert.deepEqual(parseLists(target), sourceLists());
  });

  test(`${target} routes downloads by endpoint and keeps collectors separate from app traffic`, () => {
    const match = createHostMatcher(parseLists(target));
    const cases = {
      'Library/Proxy/AppServices.list': [
        'v1.uhdnow.com',
        'v1-vod1.uhdnow.com',
        'v1-vod2.uhdnow.com',
        'relay.gode.sh',
        'accounts.assistant-ui.com',
      ],
      'Library/Direct/Download.list': ['www.uhdnow.com', 'smart.uhdnow.com', 'speed.uhdnow.com', 'edge.uhdnow.online'],
      'Registries/Registries.list': ['releases.hashicorp.com'],
      'Library/Developer/Notion.list': ['desktop-release.notion-static.com'],
      'Apple/iCloudContent.list': [
        'content.icloud.com',
        'p123-content.icloud.com',
        'edge.icloud-content.com',
        'edge-022.xacan1.icloud-content.com.cn',
      ],
      'Library/Platforms/Apple.list': ['updates.cdn-apple.com', 'iosapps.itunes.apple.com', 'developer.apple.com'],
      'Library/Platforms/Amazon.list': ['notary-submissions-prod.s3-accelerate.amazonaws.com'],
      'Library/Direct/Certificates.list': ['crt.usertrust.com'],
      'Library/Direct/CDNChina.list': [
        'v11.bdxiguavod.com',
        'apppkg-p01-bg-drcn.hihonorcdn.com',
        'conan-online.fbcontent.cn',
        'v26-microapp-dcar.dcarvod.com',
      ],
      'Library/Social/WeChat.list': ['sglong.wechat.com', 'sgminorshort.wechat.com'],
      'Library/Social/Weixin.list': ['pull-m1.wxlivecdn.com', 'c2c.cdn.wechat.com'],
      'Library/Platforms/Tencent.list': ['ta-cn-south-00001-1329476759.cos.accelerate.tencentcos.cn'],
      'Library/Platforms/Huawei.list': ['contentcenter-drcn.dbankcdn.cn'],
      'Library/Media/China.list': ['vali-g1.cp31.ott.cibntv.net'],
      'AI/AIChina.list': ['qwenwork.cn'],
      'Bank/HK.list': [
        'integrate-appgw.zajourney.com',
        'appmon-prd.zajourney.com',
        'bank-stock.zainvest.group',
        'cdn.zaticdn.com',
      ],
      'Bank/CN.list': ['www.pingan.com.cn', 'www.ccb.cn', 'www.ccb.com.cn', 'www.dongguanbank.cn'],
      'Library/Platforms/China.list': [
        'grs.hihonorcloud.com',
        'appmarket-api-drcn.hispace.hihonorcloud.com',
        'remoteconfig-drcn.platform.hihonorcloud.com',
        'www.yuanfudao.com',
        'mcp.thecandysign.com',
      ],
      'Library/Reject/HttpDNS.list': ['httpdnsmultiapivip.meituan.com', 'resolvers-cn.httpdns.aliyuncs.com'],
      'Library/Reject/Ads.list': [
        'ads-drcn.platform.hihonorcloud.com',
        'adplatform-drcn.hihonorcdn.com',
        'tracking.ads.honor.com',
        'sdkreport.e.qq.com',
        'tmead.y.qq.com',
        'ad.tencentmusic.com',
        'pgdt.gtimg.cn',
        'ecmb.bdimg.com',
      ],
      'Library/Reject/Telemetry.list': [
        'tdsdk.cpatrk.net',
        'me.cpatrk.net',
        'data-sdk-uuid-log.d.meituan.net',
        'track.lc.quark.cn',
        'metrics-drcn.dt.hihonorcloud.com',
        'logservice-drcn.dt.hihonorcloud.com',
        'apm.yun.hihonor.com',
        'tracking-data.platform.hihonorcloud.com',
        'log.zijieapi.com',
        'mon.snssdk.com',
        'tracker.ai.xiaomi.com',
        'logservice.hicloud.com',
        'rlogs.youdao.com',
        'sentry-internet.yuanfudao.com',
        'aidevice.cn-hangzhou.log.aliyuncs.com',
      ],
      'Library/Platforms/Meituan.list': ['p14.d.meituan.net', 'maplocatesdksnapshot.d.meituan.net'],
    };
    for (const [path, hosts] of Object.entries(cases)) {
      for (const host of hosts) assert.equal(match(host)?.path, path, host);
    }
    for (const host of [
      'unlisted.uhdnow.com',
      'developer.hashicorp.com',
      'cloudflaremirrors.com',
      'push.cpatrk.net',
      'status-ipv6.jpush.cn',
    ]) {
      assert.equal(match(host), undefined, host);
    }
  });

  test(`${target} publishes broker and streaming regions and preserves the original rules on the old paths`, () => {
    const snapshot = json(new URL('fixtures/legacy-broker-streaming-rules.json', import.meta.url));
    const providers = new Map(parseLists(target).map(({ path, rules }) => [path, rules]));
    for (const [path, expected] of Object.entries(snapshot)) {
      assert.deepEqual(providers.get(path), expected, path);
    }
    const regions = {
      'Broker/HK.list': snapshot['Library/Finance/Brokers.list'],
      'Streaming/HK.list': ['DOMAIN-SUFFIX,viu.tv'],
      'Streaming/TW.list': snapshot['Library/Media/Bahamut.list'],
      'Streaming/US.list': snapshot['Library/Media/Hulu.list'],
    };
    for (const [path, expected] of Object.entries(regions)) {
      assert.deepEqual(providers.get(path), expected, path);
    }
  });

  test(`${target} keeps multi-market streaming on permanent service paths`, () => {
    const match = createHostMatcher(parseLists(target));
    const destinations = {
      'Library/Media/HBO.list': ['hbo.com', 'hbogo.com', 'hbomax.com', 'hbonow.com', 'max.com', 'warnermediacdn.com'],
      'Library/Media/Viu.list': ['viu.com'],
      'Library/Media/Netflix.list': ['netflix.com'],
      'Streaming/HK.list': ['viu.tv'],
      'Streaming/TW.list': ['bahamut.com.tw', 'gamer.com.tw'],
      'Streaming/US.list': ['hulu.com', 'huluim.com', 'hulustream.com'],
      'Broker/HK.list': [
        'futunn.com',
        'lbctrl.com',
        'lbkrs.com',
        'longbridge.com',
        'longportapp.com',
        'pbkrs.com',
        'wbrks.com',
      ],
    };
    for (const [path, domains] of Object.entries(destinations)) {
      for (const domain of domains) {
        for (const host of [domain, `www.${domain}`]) assert.equal(match(host)?.path, path, host);
      }
    }
    const manifest = json(join(dist, 'manifest.json')).lists;
    for (const path of ['Library/Media/HBO.list', 'Library/Media/Viu.list']) {
      const entry = manifest.find((entry) => entry.path === path);
      assert.equal(entry.policy, 'streaming', path);
      assert.doesNotMatch(
        readFileSync(join(dist, entry[target]), 'utf8'),
        /until profiles reference the region lists/,
        path,
      );
    }
    for (const path of ['Library/Media/Hulu.list', 'Library/Media/Bahamut.list', 'Library/Finance/Brokers.list']) {
      const entry = manifest.find((entry) => entry.path === path);
      assert.match(
        readFileSync(join(dist, entry[target]), 'utf8'),
        /This path remains available until profiles reference the region lists\./,
        path,
      );
    }
    for (const entry of manifest.filter(({ subcategory }) => subcategory === 'streaming')) {
      const content = readFileSync(join(dist, entry[target]), 'utf8');
      assert.match(content, /product serves a single market/, entry.path);
      assert.match(content, /Multi-market services such as HBO Max, Viu, Netflix/, entry.path);
    }
  });

  test(`${target} preserves the published bank rules on the legacy paths in region list order`, () => {
    const snapshot = json(new URL('fixtures/legacy-bank-rules.json', import.meta.url));
    const manifest = json(join(dist, 'manifest.json')).lists;
    const regions = manifest.filter(({ subcategory }) => ['bank', 'payment'].includes(subcategory));
    for (const [path, expected] of Object.entries<string[]>(snapshot)) {
      assert.ok(!manifest.some((entry) => entry.path === path));
      const file = target === 'surge' ? path : path.replace(/\.list$/, '.yaml');
      const readRules = (file) => parseRules(target, readFileSync(join(dist, file), 'utf8'), file);
      const actual = readRules(join(target, file));
      assert.deepEqual([...actual].sort(), [...expected].sort(), path);
      const direct = path === 'Library/Bank/Direct.list';
      const contributors = regions.filter(({ region }) => (region === null || region === 'cn') === direct);
      assert.deepEqual(
        actual,
        contributors.flatMap((entry) => readRules(entry[target])),
        path,
      );
    }
  });

  test(`${target} matches Hong Kong bank arms before their mainland parents`, () => {
    const match = createHostMatcher(parseLists(target));
    for (const host of ['www.asia.ccb.com', 'hk.bankcomm.com']) assert.equal(match(host)?.path, 'Bank/HK.list', host);
    for (const host of ['www.ccb.com', 'www.bankcomm.com']) assert.equal(match(host)?.path, 'Bank/CN.list', host);
  });
}

test('catalog separates Viu and ViuTV under PCCW and leaves multi-market services unpinned', () => {
  const { owners, services } = json(join(dist, 'catalog/services.json'));
  assert.deepEqual(
    owners.find(({ id }) => id === 'pccw'),
    { id: 'pccw', names: { en: 'PCCW', 'zh-Hans': '电讯盈科', 'zh-Hant': '電訊盈科' } },
  );
  assert.deepEqual(
    services.find(({ id }) => id === 'viu'),
    {
      id: 'viu',
      names: { en: 'Viu' },
      icon: 'icons/viu.png',
      owner: 'pccw',
      category: 'video',
      domains: ['viu.com'],
    },
  );
  assert.deepEqual(
    services.find(({ id }) => id === 'viutv'),
    {
      id: 'viutv',
      names: { en: 'ViuTV' },
      icon: 'icons/viutv.png',
      owner: 'pccw',
      category: 'video',
      subcategory: 'streaming',
      region: 'hk',
      domains: ['viu.tv'],
    },
  );
  assert.deepEqual(
    services.find(({ id }) => id === 'hbo-max'),
    {
      id: 'hbo-max',
      names: { en: 'HBO Max' },
      icon: 'icons/hbo-max.png',
      category: 'video',
      domains: ['hbo.com', 'hbogo.com', 'hbomax.com', 'hbonow.com', 'max.com', 'warnermediacdn.com'],
    },
  );
  for (const [id, subcategory, region] of [
    ['hulu', 'streaming', 'us'],
    ['bahamut', 'streaming', 'tw'],
    ['futu', 'broker', 'hk'],
    ['longbridge', 'broker', 'hk'],
  ]) {
    const service = services.find((service) => service.id === id);
    assert.equal(service.subcategory, subcategory, id);
    assert.equal(service.region, region, id);
  }
});

test('both targets select the source list for every protected host and catalog domain', () => {
  const hosts = new Set<string>(json(join(dist, 'protected.json')).map(({ host }) => host));
  for (const service of json(join(dist, 'catalog/services.json')).services) {
    for (const domain of service.domains) hosts.add(domain);
  }
  const sourceMatch = createHostMatcher(sourceLists());
  const surgeMatch = createHostMatcher(parseLists('surge'));
  const mihomoMatch = createHostMatcher(parseLists('mihomo'));
  for (const host of hosts) {
    const path = sourceMatch(host)?.path;
    assert.equal(surgeMatch(host)?.path, path, host);
    assert.equal(mihomoMatch(host)?.path, path, host);
  }
});

test('reference matcher respects profile order, label boundaries and domain patterns', () => {
  const match = createHostMatcher([
    { path: 'exact', rules: ['DOMAIN,api.example.org'] },
    { path: 'wildcard', rules: ['DOMAIN-WILDCARD,cdn-?*.example.org'] },
    { path: 'suffix', rules: ['DOMAIN-SUFFIX,example.org'] },
    { path: 'keyword', rules: ['DOMAIN-KEYWORD,cdn'] },
  ]);
  assert.equal(match('api.example.org')?.path, 'exact');
  assert.equal(match('cdn-a1.example.org')?.path, 'wildcard');
  assert.equal(match('cdn-.example.org')?.path, 'suffix');
  assert.equal(match('example.org')?.path, 'suffix');
  assert.equal(match('cdn.test')?.path, 'keyword');
  assert.equal(match('myexample.org'), undefined);
});

test('an unsupported rule type or target has no silent fallback', () => {
  assert.throws(() => targetRule('mihomo', 'UNKNOWN,example.org'), /no mapping for UNKNOWN/);
  assert.throws(() => targetRule('other' as 'surge', 'DOMAIN,example.org'), /no mapping for DOMAIN/);
});

function regionFixture() {
  const lists: any[] = [
    { path: 'Shared.list', title: 'Shared', kind: 'service', policy: 'direct', header: [] },
    { path: 'Bank.list', title: 'Banks', kind: 'region', subcategory: 'bank', zh: '银行', header: ['Bank routing.'] },
    {
      path: 'Last.list',
      title: 'Last',
      kind: 'policy',
      policy: 'proxy',
      header: [],
      blocks: [{ rules: ['DOMAIN,last.example'] }],
    },
  ];
  const services: any[] = [
    {
      id: 'parent',
      name: 'Parent',
      category: 'finance',
      subcategory: 'bank',
      region: 'cn',
      routes: ['DOMAIN-SUFFIX,bank.example'],
      lists: { 'Shared.list': ['DOMAIN,shared.example'] },
    },
    {
      id: 'branch',
      name: 'Branch',
      category: 'finance',
      subcategory: 'bank',
      region: 'hk',
      routes: [{ note: 'Branch login.', rules: ['DOMAIN,login.bank.example'] }],
    },
    {
      id: 'local',
      name: 'Local',
      category: 'finance',
      subcategory: 'bank',
      region: 'hk',
      exit: 'direct',
      routes: ['DOMAIN,local.example'],
    },
  ];
  function build() {
    const files = { ...empty(), 'routing/lists.json': lists };
    for (const { id, name, category, hosts = [], ...service } of services) {
      const rules = [service.routes ?? [], ...Object.values(service.lists ?? {})]
        .flat()
        .flatMap((block) => block.rules ?? block);
      const domains = [
        ...new Set([
          ...hosts,
          ...rules.filter((rule) => /^DOMAIN(-SUFFIX)?,/.test(rule)).map((rule) => rule.split(',')[1]),
        ]),
      ];
      files[`brands/${id}.json`] = { names: { en: name }, category, ...(domains.length ? { domains } : {}) };
      files[`routing/services/${id}.json`] = service;
    }
    return buildArtifacts(load(files)) as Map<string, any>;
  }
  return { lists, services, build };
}

test('regional routes expand in place for both clients and publish service identities', () => {
  const { lists: definitions, build } = regionFixture();
  Object.assign(definitions[1], { intro: 'Choose a local exit.', sni: true });
  const files = build();
  const { lists } = JSON.parse(files.get('manifest.json'));
  assert.deepEqual(
    lists.map(({ path }) => path),
    ['Shared.list', 'Bank/Direct.list', 'Bank/HK.list', 'Bank/CN.list', 'Last.list'],
  );
  assert.deepEqual(lists.slice(1, 4), [
    {
      path: 'Bank/Direct.list',
      title: 'Banks, direct',
      policy: 'direct',
      sni: true,
      region: null,
      subcategory: 'bank',
      surge: 'surge/Bank/Direct.list',
      mihomo: 'mihomo/Bank/Direct.yaml',
    },
    {
      path: 'Bank/HK.list',
      title: 'Banks in Hong Kong',
      policy: 'region',
      sni: true,
      region: 'hk',
      subcategory: 'bank',
      surge: 'surge/Bank/HK.list',
      mihomo: 'mihomo/Bank/HK.yaml',
    },
    {
      path: 'Bank/CN.list',
      title: 'Banks in China',
      policy: 'region',
      sni: true,
      region: 'cn',
      subcategory: 'bank',
      surge: 'surge/Bank/CN.list',
      mihomo: 'mihomo/Bank/CN.yaml',
    },
  ]);
  for (const target of ['surge', 'mihomo']) {
    assert.match(files.get(lists[1][target]), /^# Expects DIRECT\. Choose a local exit\.$/m);
    assert.match(
      files.get(lists[2][target]),
      /^# Expects a policy that exits in Hong Kong, or DIRECT where the gateway sits in Hong Kong\. Choose a local exit\.$/m,
    );
    for (const list of lists.slice(1, 4)) assert.match(files.get(list[target]), /^# Bank routing\.$/m);
    assert.match(files.get(lists[2][target]), /^# Branch login\.$/m);
    const rules = parseLists(target, (path) => files.get(path)).map((list) => list.rules);
    assert.deepEqual(rules, [
      ['DOMAIN,shared.example'],
      ['DOMAIN,local.example'],
      ['DOMAIN,login.bank.example'],
      ['DOMAIN-SUFFIX,bank.example'],
      ['DOMAIN,last.example'],
    ]);
  }
  const catalog = JSON.parse(files.get('catalog/services.json'));
  assert.deepEqual(catalog.subcategories, [{ id: 'bank', names: { en: 'Banks', 'zh-Hans': '银行' } }]);
  assert.deepEqual(catalog.services, [
    {
      id: 'branch',
      names: { en: 'Branch' },
      category: 'finance',
      subcategory: 'bank',
      region: 'hk',
      domains: ['login.bank.example'],
    },
    {
      id: 'local',
      names: { en: 'Local' },
      category: 'finance',
      subcategory: 'bank',
      region: 'hk',
      domains: ['local.example'],
    },
    {
      id: 'parent',
      names: { en: 'Parent' },
      category: 'finance',
      subcategory: 'bank',
      region: 'cn',
      domains: ['bank.example', 'shared.example'],
    },
  ]);
});

test('independent regions use code order and a second subcategory expands from data alone', () => {
  const { lists, services, build } = regionFixture();
  lists.push({ path: 'Finance/Pay.list', kind: 'region', subcategory: 'card-payment', title: 'Payments', header: [] });
  services[1].routes = ['DOMAIN,notbank.example'];
  Object.assign(services[2], { subcategory: 'card-payment', region: 'fi', exit: undefined });
  services.reverse();
  const files = build();
  const manifest = JSON.parse(files.get('manifest.json')).lists;
  assert.deepEqual(
    manifest.map(({ path }) => path),
    ['Shared.list', 'Bank/CN.list', 'Bank/HK.list', 'Last.list', 'Finance/Pay/FI.list'],
  );
  assert.equal(manifest.at(-1).title, 'Payments in FI');
  assert.deepEqual(JSON.parse(files.get('catalog/services.json')).subcategories.at(-1), {
    id: 'card-payment',
    names: { en: 'Payments' },
  });
});

test('a service with a subcategory must supply routes', () => {
  const { services, build } = regionFixture();
  delete services[1].routes;
  services[1].hosts = ['branch.example'];
  assert.throws(build, /service branch: subcategory requires routes/);
});

test('a legacy provider stays readable when its last service changes region', () => {
  const { lists, services, build } = regionFixture();
  lists[1].legacy = { proxy: 'Old/Proxy.list', direct: 'Old/Direct.list' };
  services[1].region = 'cn';
  const files = build();
  assert.deepEqual(parseRules('surge', files.get('surge/Old/Proxy.list'), 'Old/Proxy.list'), []);
  assert.match(files.get('mihomo/Old/Proxy.yaml'), /^payload: \[\]$/m);
});

test('a generated path cannot replace a declared list', () => {
  const { lists, build } = regionFixture();
  lists[2].path = 'Bank/HK.list';
  assert.throws(build, /generated list Bank\/HK\.list is already declared/);
});

for (const [proxy, error] of [
  ['../Proxy.list', /legacy.proxy must be a relative .list path/],
  ['Archive/Direct.list', /conflicting legacy policies/],
  ['Last.list', /legacy path is already declared/],
  ['Bank/HK.list', /generated list Bank\/HK\.list is already declared/],
] as [string, RegExp][]) {
  test(`a legacy path rejects ${proxy}`, () => {
    const { lists, build } = regionFixture();
    lists[1].legacy = { proxy, direct: 'Archive/Direct.list' };
    assert.throws(build, error);
  });
}

test('a suffix ordering cycle fails the build', () => {
  const { services, build } = regionFixture();
  services[0].routes.push('DOMAIN-SUFFIX,branch.hk.example');
  services[1].routes[0].rules.push('DOMAIN-SUFFIX,hk.example');
  assert.throws(build, /cycle.*Bank\/CN\.list.*Bank\/HK\.list/);
});

for (const [broader, narrower] of [
  ['DOMAIN-SUFFIX,bank.example', 'DOMAIN-WILDCARD,*.bank.example'],
  ['DOMAIN-WILDCARD,*bank.example', 'DOMAIN-SUFFIX,bank.example'],
  ['DOMAIN-WILDCARD,login?bank.example', 'DOMAIN,login.bank.example'],
  ['DOMAIN-WILDCARD,cdn-?*.bank.example', 'DOMAIN-WILDCARD,cdn-??*.bank.example'],
  ['IP-CIDR,192.0.2.0/24,no-resolve', 'IP-CIDR,192.0.2.128/25,no-resolve'],
  ['IP-CIDR6,2001:db8:1::/48,no-resolve', 'IP-CIDR6,2001:db8:1:8000::/49,no-resolve'],
]) {
  test(`${narrower} precedes ${broader}`, () => {
    const { services, build } = regionFixture();
    services[0].routes = [broader];
    Object.assign(services[1], { routes: [narrower], hosts: ['branch.example'] });
    const { lists } = JSON.parse(build().get('manifest.json'));
    assert.deepEqual(
      lists.slice(1, 4).map(({ path }) => path),
      ['Bank/Direct.list', 'Bank/HK.list', 'Bank/CN.list'],
    );
  });
}

test('partial wildcard and suffix overlap preserves region code order', () => {
  const { services, build } = regionFixture();
  services[0].routes = ['DOMAIN-WILDCARD,api.*.example'];
  services[1].routes = ['DOMAIN-SUFFIX,bank.example'];
  const { lists } = JSON.parse(build().get('manifest.json'));
  assert.deepEqual(
    lists.slice(1, 4).map(({ path }) => path),
    ['Bank/Direct.list', 'Bank/CN.list', 'Bank/HK.list'],
  );
});

for (const rule of [
  'DOMAIN-SUFFIX,arm.bank.example',
  'DOMAIN-WILDCARD,*arm.bank.example',
  'IP-CIDR,192.0.2.0/24,no-resolve',
]) {
  test(`a direct rule cannot shadow a regional route with ${rule}`, () => {
    const { services, build } = regionFixture();
    services[1].routes[0].rules = ['DOMAIN,login.arm.bank.example', 'IP-CIDR,192.0.2.128/25,no-resolve'];
    services[2].routes.push(rule);
    assert.throws(build, /Bank\/HK\.list must precede the direct list Bank\/Direct\.list/);
  });
}

for (const rule of ['IP-CIDR,192.0.2.0/24,no-resolve', 'IP-CIDR6,2001:db8::/32,no-resolve']) {
  test(`generated lists reject duplicate network ${rule}`, () => {
    const { services, build } = regionFixture();
    services[0].routes.push(rule);
    services[2].routes.push(rule);
    assert.throws(build, { message: `service parent: ${rule} appears in both Bank/Direct.list and Bank/CN.list` });
  });
}

for (const rule of [
  'IP-CIDR,192.0.2.1/24,no-resolve',
  'IP-CIDR6,2001:db8::1/64,no-resolve',
  'IP-CIDR6,2001:0db8:0:0:0:0:0:0/32,no-resolve',
  'IP-CIDR6,2001:DB8::/32,no-resolve',
  'IP-CIDR6,2001:::db8/32,no-resolve',
]) {
  test(`generated lists reject non-canonical CIDR ${rule}`, () => {
    const { services, build } = regionFixture();
    services[0].routes.push(rule);
    assert.throws(build, /must use a canonical CIDR/);
  });
}

for (const [type, value] of [
  ['DOMAIN-KEYWORD', 'bank'],
  ['PROCESS-NAME', 'bank'],
  ['UNKNOWN', 'bank'],
]) {
  test(`routes reject ${type}`, () => {
    const { services, build } = regionFixture();
    services[0].routes.push(`${type},${value}`);
    assert.throws(build, new RegExp(`${type} is not allowed in routes`));
  });
}

for (const [field, value] of [
  ['region', 'hk'],
  ['exit', 'direct'],
  ['routes', ['DOMAIN,branch.example']],
] as [string, unknown][]) {
  test(`a service cannot supply ${field} without a subcategory`, () => {
    const { services, build } = regionFixture();
    services[1] = { id: 'branch', name: 'Branch', category: 'finance', hosts: ['branch.example'], [field]: value };
    const requirement = field === 'routes' ? 'require' : 'requires';
    assert.throws(build, new RegExp(`service branch: ${field} ${requirement} a subcategory`));
  });
}

for (const [field, value, error] of [
  ['subcategory', 'broker', /undeclared subcategory broker/],
  ['region', undefined, /region must be/],
  ['region', 'HK', /region must be/],
  ['region', 'zz', /region must be/],
  ['exit', 'proxy', /exit must be direct/],
] as [string, string | undefined, RegExp][]) {
  test(`regional service validation rejects ${field} = ${value}`, () => {
    const { services, build } = regionFixture();
    services[1][field] = value;
    assert.throws(build, error);
  });
}

for (const [field, value] of [
  ['policy', 'region'],
  ['policySuffix', ' locally'],
  ['blocks', []],
] as [string, unknown][]) {
  test(`a region declaration rejects ${field}`, () => {
    const { lists, build } = regionFixture();
    lists[1][field] = value;
    assert.throws(build, new RegExp(`unknown key ${field}`));
  });
}
