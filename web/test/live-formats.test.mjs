import assert from 'node:assert/strict';
import test from 'node:test';
import { handleLive } from '../src/worker/live.ts';

const networks = {
  lion: { boards: { format: 'arrivelah', keys: ['09023'] } },
  pearl: {
    boards: { format: 'mtr-next-train', keys: ['EAL-EXC', 'EAL-RAC', 'LR-600'] },
    status: { format: 'td-traffic-news' },
  },
  capital: {
    status: { format: 'odpt-status', keys: ['Toei', 'JR-East'] },
    trains: { format: 'odpt-trains', keys: ['Toei.Asakusa', 'Toei.NipporiToneri', 'JR-East.Yamanote'] },
  },
};
const morning = Date.parse('2027-01-02T09:12:34+08:00');
const stamp = '2027-01-02 09:12:34';

/** What the Worker says when the feed answers this at that time. */
function reader(t, start) {
  let body;
  let now = start;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async () => new Response(typeof body === 'string' ? body : JSON.stringify(body)));
  return async (path, answer, at = start) => {
    [body, now] = [answer, at];
    const response = await handleLive(new Request('https://atlas.harisfox.com/live/' + path), networks);
    if (response.status !== 200) {
      assert.equal(response.status, 503);
      return;
    }
    return response.json();
  };
}

test('only monitored buses inside the frame have a position, and each visit keeps its own', async (t) => {
  const read = reader(t, morning);
  const next = {
    time: '2027-01-02T09:15:00+08:00',
    monitored: 1,
    lng: 103.835,
    lat: 1.304,
    visit_number: 2,
    destination_code: '44009',
    load: 'SEA',
    type: 'DD',
    feature: 'WAB',
  };
  const { updated, rows } = await read('lion/boards/09023', {
    services: [
      {
        no: '190',
        next,
        next2: { ...next, monitored: 0, visit_number: 1, load: 'LSD', type: 'BD', feature: '' },
        subsequent: next,
        next3: { ...next, lat: 0, destination_code: '', load: 'SDA', type: '' },
      },
    ],
  });
  assert.equal(updated, morning);
  assert.deepEqual(rows, [
    {
      line: '190',
      to: '44009',
      visit: 2,
      monitored: true,
      time: Date.parse(next.time),
      position: [103.835, 1.304],
      load: 'seats',
      vehicle: 'double',
      accessible: true,
    },
    {
      line: '190',
      to: '44009',
      visit: 1,
      monitored: false,
      time: Date.parse(next.time),
      load: 'full',
      vehicle: 'bendy',
      accessible: false,
    },
    { line: '190', visit: 2, monitored: true, time: Date.parse(next.time), load: 'standing', accessible: true },
  ]);
});

test('buses come in the order of their time, and none due is not the same as a wrong or old answer', async (t) => {
  const read = reader(t, morning);
  const bus = (minutes) => ({ time: new Date(morning + minutes * 60_000).toISOString(), monitored: 1 });
  const services = (...buses) => ({ services: buses.map((next, i) => ({ no: String(i + 1), next })) });
  const board = (answer, at) => read('lion/boards/09023', answer, at);
  const lines = ({ rows }) => rows.map(({ line }) => line);
  assert.deepEqual(lines(await board(services(bus(9), bus(3)))), ['2', '1']);
  assert.deepEqual(lines(await board(services(bus(-0.9), bus(-1.1), bus(239), bus(241)))), ['1', '3']);
  assert.deepEqual(lines(await board({ services: [] })), []);
  assert.deepEqual(lines(await board({ services: [{ no: '190', next: null, next2: { time: '' } }] })), []);
  assert.equal(await board(services(bus(3)), morning + 3_600_000), undefined);
  for (const wrong of ['null', '{}', 'not json', { services: {} }, { services: [{ next: bus(3) }] }])
    assert.equal(await board(wrong), undefined, JSON.stringify(wrong));
  assert.equal(await board({ services: [{ no: '<b>', next: bus(3) }] }), undefined);
});

const train = { time: stamp, plat: '1', dest: 'LOW' };
const heavy = (trains, rest) => ({
  status: 1,
  sys_time: stamp,
  curr_time: stamp,
  data: { 'EAL-EXC': { UP: trains } },
  ...rest,
});

test('trains keep their branch, the way by the racecourse, and whether the time is a departure', async (t) => {
  const read = reader(t, morning);
  const later = '2027-01-02 09:20:00';
  const board = await read(
    'pearl/boards/EAL-EXC',
    heavy([
      { ...train, plat: '10' },
      { ...train, plat: 2, time: later, dest: 'LMC' },
      { ...train, route: 'RAC', timeType: 'D' },
      { ...train, time: '2027-01-02 09:12:00' },
    ]),
  );
  assert.deepEqual(board, {
    updated: morning,
    rows: [
      { line: 'EAL', platform: '1', to: 'EAL-LOW', time: morning, via: 'EAL-RAC' },
      { line: 'EAL', platform: '2', to: 'EAL-LMC', time: Date.parse('2027-01-02T09:20:00+08:00'), arrives: true },
      { line: 'EAL', platform: '10', to: 'EAL-LOW', time: morning, arrives: true },
    ],
  });
  for (const rest of [{ isdelay: 'Y' }, { Isdelay: 'Y' }])
    assert.equal((await read('pearl/boards/EAL-EXC', heavy([train], rest))).delayed, true);
});

test('a board is as old as its oldest part, and a prediction that is too old or wrong counts as no answer', async (t) => {
  const read = reader(t, morning);
  const board = (answer, at) => read('pearl/boards/EAL-EXC', answer, at);
  const behind = heavy([train], { data: { 'EAL-EXC': { curr_time: '2027-01-02 09:12:04', UP: [train] } } });
  assert.equal((await board(behind)).updated, morning - 30_000);
  assert.equal(await board(behind, morning + 16_000), undefined);
  assert.ok(await board(heavy([train]), morning + 45_000));
  assert.equal(await board(heavy([train]), morning + 46_000), undefined);
  assert.equal(await board(heavy([train]), morning - 16_000), undefined);
  assert.equal(await read('pearl/boards/EAL-RAC', heavy([train])), undefined);
  for (const wrong of [
    heavy(undefined),
    heavy(null),
    heavy(Array(81).fill(train)),
    heavy([null]),
    heavy([{ ...train, dest: 'Lo Wu' }]),
    heavy([{ ...train, plat: '' }]),
    heavy([{ ...train, time: 'soon' }]),
    heavy([{ ...train, time: '2027-01-03 09:13:00' }]),
    heavy([train], { sys_time: undefined }),
    [],
  ])
    assert.equal(await board(wrong), undefined, JSON.stringify(wrong).slice(0, 200));
});

test('a station without an answer, a closed service and an unknown state stay apart', async (t) => {
  const read = reader(t, morning);
  const board = (answer) => read('pearl/boards/EAL-RAC', { timestamp: stamp, ...answer });
  const empty = { updated: morning, rows: [] };
  assert.deepEqual(await board({ status: 0, error: { errorCode: 'NT-204' } }), { ...empty, unknown: true });
  assert.deepEqual(await board({ status: 2 }), { ...empty, unknown: true });
  const message = 'Special train service arrangements are now in place.';
  assert.deepEqual(await board({ status: 0, url: 'https://www.mtr.com.hk', message }), { ...empty, message });
  assert.equal(await board({ status: 0, message }), undefined);
  assert.deepEqual(await board({ status: 1, curr_time: stamp, data: { 'EAL-RAC': { UP: [], DOWN: [] } } }), empty);
});

test('light rail shows special trains, minutes, words instead of a time, and trains that do not run', async (t) => {
  const read = reader(t, morning);
  const next = { dest_en: 'Siu Hong', dest_ch: '兆康', arrival_departure: 'D', route_no: '751', special: 0 };
  const platform = (platform_id, ...route_list) => ({ platform_id, route_list });
  const board = (...platform_list) =>
    read('pearl/boards/LR-600', { status: 1, system_time: stamp, platform_list: platform_list });
  const towards = { name: 'Siu Hong', zhHant: '兆康' };
  const { rows } = await board(
    platform(
      3,
      { ...next, time_en: '8 mins', time_ch: '8 分鐘', train_length: 1, arrival_departure: 'A' },
      {
        ...next,
        time_en: 'Departing',
        time_ch: '正在離開',
        special: 1,
        additionalInfo1: '751P*',
        train_length: 2,
        routeRemarkEng2: 'To Tin Yat',
        routeRemarkChi2: '往天逸',
      },
    ),
    platform('2', { ...next, time_en: '-', time_ch: '-', stop: 1, train_length: 3 }),
    { platform_id: 1, end_service_status: 1 },
  );
  assert.deepEqual(rows, [
    { line: '751', platform: '2', towards, label: { name: '-', zhHant: '-' }, stopped: true },
    {
      line: '751P*',
      platform: '3',
      towards,
      label: { name: 'Departing', zhHant: '正在離開' },
      cars: 2,
      remark: { name: 'To Tin Yat', zhHant: '往天逸' },
      special: true,
    },
    { line: '751', platform: '3', towards, time: morning + 480_000, cars: 1, arrives: true },
  ]);
  for (const wrong of [
    platform('A1'),
    platform(1, { ...next, time_en: '' }),
    platform(1, { ...next, time_en: '1 min', dest_en: '' }),
    platform(1, { ...next, time_en: '1 min', special: 1 }),
  ])
    assert.equal(await board(wrong), undefined, JSON.stringify(wrong));
  assert.equal(await read('pearl/boards/LR-600', { status: 1, system_time: stamp }), undefined);
});

test('traffic news counts when it is about the railways or trams, and for a day', async (t) => {
  const read = reader(t, morning);
  const news = (en, zh = '', at = stamp) =>
    `<message><ANNOUNCEMENT_DATE>${at}</ANNOUNCEMENT_DATE><CONTENT_EN>${en}</CONTENT_EN><CONTENT_CN>${zh}</CONTENT_CN></message>`;
  const notices = async (messages, at) =>
    (await read('pearl/status', `<list xmlns="x">${messages}</list>`, at))?.notices;
  assert.deepEqual(await notices(news('MTR &amp; bus service change', '港鐵服務更改', '2027-01-02T09:00:00')), [
    {
      kind: 'service',
      text: { name: 'MTR & bus service change', zhHant: '港鐵服務更改' },
      published: Date.parse('2027-01-02T09:00:00+08:00'),
    },
  ]);
  for (const en of ['Light Rail', 'East Rail Line', 'Airport Express train', 'Hong Kong Tramways'])
    assert.equal((await notices(news(en))).length, 1, en);
  assert.deepEqual((await notices(news('', '電車服務受阻')))[0].text, { zhHant: '電車服務受阻' });
  assert.deepEqual(await notices(news('Road closed near the airport', '道路封閉')), []);
  assert.equal((await notices(news('MTR'), morning + 86_400_000)).length, 1);
  assert.deepEqual(await notices(news('MTR'), morning + 86_401_000), []);
  assert.deepEqual(await notices(news('MTR'), morning - 61_000), []);
  assert.deepEqual(await notices(news('MTR', '', 'today')), []);
  assert.equal((await notices(news('MTR').repeat(12))).length, 10);
  assert.deepEqual(await read('pearl/status', '<list/>'), { updated: morning, notices: [] });
  assert.equal(await read('pearl/status', '<html>Down</html>'), undefined);
});

const evening = Date.parse('2027-01-02T17:37:00+09:00');
const made = { 'dc:date': '2027-01-02T17:36:00+09:00', 'dct:valid': '2027-01-02T17:41:00+09:00' };

test('a line in normal service is told from one with a delay, and an old status is no answer', async (t) => {
  const read = reader(t, evening);
  const line = (name, text, status) => ({
    ...made,
    'odpt:railway': `odpt.Railway:${name}`,
    'odpt:timeOfOrigin': '2027-01-02T00:00:00+09:00',
    'odpt:trainInformationText': text,
    'odpt:trainInformationStatus': status,
  });
  const calm = { ja: '現在、１５分以上の遅延はありません。' };
  const status = (answer, at) => read('capital/status', answer, at);
  const published = Date.parse('2027-01-02T00:00:00+09:00');
  const delay = { ja: '人身事故の影響で遅延しています。', en: 'Delays due to an incident.' };
  assert.deepEqual(
    await status([
      line('Toei.Oedo', delay, { ja: '遅延', en: 'Delayed' }),
      line('Toei.Asakusa', calm),
      line('JR-East.Yamanote', calm),
      line('Keisei.Main', calm),
    ]),
    {
      updated: Date.parse(made['dc:date']),
      notices: [
        { kind: 'service', lines: ['JR-East.Yamanote'], normal: true, text: { local: calm.ja }, published },
        { kind: 'service', lines: ['Toei.Asakusa'], normal: true, text: { local: calm.ja }, published },
        { kind: 'service', lines: ['Toei.Oedo'], text: { local: delay.ja, name: delay.en }, published },
      ],
    },
  );
  const normal = async (...said) => (await status([line('Toei.Mita', ...said)])).notices[0].normal;
  assert.equal(await normal(calm, { ja: '運転見合わせ' }), undefined);
  assert.equal(await normal({ en: 'Operating normally' }), true);
  assert.equal(await normal({ ja: '一部の列車に遅れ' }, { ja: '平常運転' }), undefined);
  assert.deepEqual((await status([line('Toei.Mita', undefined, { ja: '平常運転' })])).notices[0], {
    kind: 'service',
    lines: ['Toei.Mita'],
    normal: true,
    text: { local: '平常運転' },
    published,
  });

  const open = { ...line('Toei.Mita', calm), 'dct:valid': undefined };
  assert.ok(await status([line('Toei.Mita', calm)], Date.parse('2027-01-02T17:42:00+09:00')));
  assert.equal(await status([line('Toei.Mita', calm)], Date.parse('2027-01-02T17:42:01+09:00')), undefined);
  assert.ok(await status([open], Date.parse('2027-01-02T17:51:00+09:00')));
  assert.equal(await status([open], Date.parse('2027-01-02T17:51:01+09:00')), undefined);
  assert.equal(await status([open], Date.parse('2027-01-02T17:34:59+09:00')), undefined);
  for (const wrong of [[], {}, [null], [line('Toei.Mita')], [line('Keisei.Main', calm)], Array(41).fill(open)])
    assert.equal(await status(wrong), undefined, JSON.stringify(wrong).slice(0, 200));
});

test('trains name the stations of other operators, and a line that tells no positions has none', async (t) => {
  const read = reader(t, evening);
  const southbound = {
    ...made,
    'odpt:railway': 'odpt.Railway:Toei.Asakusa',
    'odpt:trainNumber': '1754K',
    'odpt:trainType': 'odpt.TrainType:Toei.RapidLimitedExpress',
    'odpt:trainOwner': 'odpt.Operator:Keisei',
    'odpt:railDirection': 'odpt.RailDirection:Southbound',
    'odpt:fromStation': 'odpt.Station:Toei.Asakusa.Daimon',
    'odpt:toStation': null,
    'odpt:originStation': ['odpt.Station:Keisei.Main.KeiseiTakasago'],
    'odpt:destinationStation': ['odpt.Station:Keikyu.Airport.HanedaAirportTerminal1and2'],
    'odpt:delay': 120,
  };
  const northbound = {
    ...made,
    'dc:date': '2027-01-02T17:36:30+09:00',
    'odpt:railway': 'odpt.Railway:Toei.Asakusa',
    'odpt:trainNumber': '1701T',
    'odpt:railDirection': 'odpt.RailDirection:Northbound',
    'odpt:fromStation': 'odpt.Station:Toei.Asakusa.Shimbashi',
    'odpt:toStation': 'odpt.Station:Toei.Asakusa.HigashiGinza',
    'odpt:destinationStation': ['odpt.Station:Toei.Asakusa.Oshiage'],
    'odpt:delay': -5,
  };
  const trains = (answer, at) => read('capital/trains/Toei.Asakusa', answer, at);
  const updated = Date.parse(northbound['dc:date']);
  assert.deepEqual(
    await trains([southbound, northbound, { ...southbound, 'odpt:railway': 'odpt.Railway:Toei.Mita' }]),
    {
      updated,
      trains: [
        {
          number: '1701T',
          kind: 'Local',
          direction: 'Northbound',
          from: 'Toei.Asakusa.Shimbashi',
          to: 'Toei.Asakusa.HigashiGinza',
          destination: 'Toei.Asakusa.Oshiage',
          delay: 0,
          updated,
        },
        {
          number: '1754K',
          kind: 'RapidLimitedExpress',
          direction: 'Southbound',
          from: 'Toei.Asakusa.Daimon',
          origin: 'Keisei.Main.KeiseiTakasago',
          destination: 'Keikyu.Airport.HanedaAirportTerminal1and2',
          delay: 120,
          updated: Date.parse(made['dc:date']),
        },
      ],
    },
  );
  assert.deepEqual(await read('capital/trains/Toei.NipporiToneri', []), { updated: evening, trains: [] });
  const yamanote = { ...northbound, 'odpt:railway': 'odpt.Railway:JR-East.Yamanote' };
  assert.equal((await read('capital/trains/JR-East.Yamanote', [southbound, yamanote])).trains.length, 1);

  const open = { ...southbound, 'dct:valid': undefined };
  assert.ok(await trains([open], Date.parse('2027-01-02T17:46:00+09:00')));
  for (const [wrong, at] of [
    [[southbound], Date.parse('2027-01-02T17:42:01+09:00')],
    [[open], Date.parse('2027-01-02T17:46:01+09:00')],
    [[{ ...southbound, 'odpt:railway': 'odpt.Railway:Toei.Mita' }]],
    [[{ ...southbound, 'odpt:trainNumber': '' }]],
    [[{ ...southbound, 'odpt:fromStation': null }]],
    [Array(251).fill(southbound)],
    [{}],
  ])
    assert.equal(await trains(wrong, at), undefined, JSON.stringify(wrong).slice(0, 200));
});
