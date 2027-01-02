import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { refreshKorea } from '../src/refresh/korea.ts';
import { sample } from './sample.ts';

const korean = { id: 'korean-air', region: 'kr', iata: ['KE'], icao: ['KAL'], sources: [], checked: '2026-12-30' };
const subjects = {
  airlines: [korean, { ...korean, id: 'cargo', cargo: true as const, iata: ['5Y'], icao: ['GTI'] }],
  airports: ['ICN', 'PUS', 'GMP', 'PEK', 'HET'].map((iata) => ({
    ...sample()['airports/hk.json']['hong-kong-airport'],
    id: `airport-${iata.toLowerCase()}`,
    iata,
    region: ['PEK', 'HET'].includes(iata) ? 'cn' : 'kr',
  })),
};

// The portal publishes the header and weekday names in EUC-KR.
const header = Buffer.from(
  'x9ew+LvnLL/ux9fG7bjtLMPiud+w+MfXLLW1wviw+MfXLMPiud+9w7CjLLW1wvi9w7CjLL/ux9e/5MDPLL3DwNvAz8DaLMG+t+HAz8DaDQo=',
  'base64',
);
const week = Buffer.from('bff9c8adbcf6b8f1b1ddc5e4c0cf', 'hex').toString('latin1');
const domestic = 'KAL,KE1401,ICN,PUS,06:35,07:45,월화수목금토일,2026-03-29,2026-10-24';
const international = 'KAL,KE2051,GMP,PEK,09:05,10:25,월화수목금토일,2026-03-29,2026-10-24';

function portal(t: TestContext, rows: string[], license = '이용허락범위 제한 없음') {
  t.mock.method(globalThis, 'fetch', async ({ url }: Request) => {
    const { pathname, searchParams } = new URL(url);
    const identifier = pathname.split('/')[2];
    if (pathname.endsWith('/fileData.do')) {
      const dataset = {
        url,
        identifier,
        creator: { name: '한국공항공사' },
        license: { name: license },
        encodingFormat: 'CSV',
      };
      return new Response(`<script type="application/ld+json">${JSON.stringify(dataset)}</script>
        <strong>전체 행</strong><div class="value">${identifier === '15003087' ? rows.length : 1}</div>
        fn_fileDataDown('${identifier}', 'uddi:1234', '', '1', '1')`);
    }
    if (pathname.endsWith('/selectFileDataDownload.do'))
      return Response.json({ status: true, atchFileId: 'FILE_' + searchParams.get('publicDataPk'), fileDetailSn: '1' });
    assert.equal(pathname, '/cmm/cmm/fileDownload.do');
    const records = searchParams.get('atchFileId') === 'FILE_15003087' ? rows : [domestic];
    const csv = records.join('\r\n').replace(/[월화수목금토일]/g, (name) => {
      const offset = '월화수목금토일'.indexOf(name) * 2;
      return week.slice(offset, offset + 2);
    });
    return new Response(Buffer.concat([header, Buffer.from(csv, 'latin1')]));
  });
}

test('the two Korean releases preserve the published flight numbers, directions and local times', async (t) => {
  portal(t, [international, 'KAL,KE2052,PEK,GMP,11:45,15:00,화목일,2026-03-29,2026-04-11']);
  const { flights, ...feed } = await refreshKorea(subjects);
  assert.deepEqual(feed, { source: 'kr', start: '2026-03-29', end: '2026-10-24' });
  assert.deepEqual(
    flights.map((f) => [f.id, f.region, f.number, f.from, f.to, f.departure, f.arrival, f.days]),
    [
      ['korean-air', 'kr', 'KE2051', 'GMP', 'PEK', '09:05', '10:25', '1234567'],
      ['korean-air', 'kr', 'KE1401', 'ICN', 'PUS', '06:35', '07:45', '1234567'],
      ['korean-air', 'kr', 'KE2052', 'PEK', 'GMP', '11:45', '15:00', '247'],
    ],
  );
  assert.equal(flights[2].end, '2026-04-09');
});

test('duplicate windows and conflicting amendments leave only the unambiguous service dates', async (t) => {
  const row = 'KAL,KE2051,GMP,PEK,09:05,10:25,월수,2026-03-30,2026-04-15';
  portal(t, [row, row, 'KAL,KE2051,GMP,PEK,09:40,10:55,월,2026-04-06,2026-04-06', row]);
  const { flights } = await refreshKorea(subjects);
  assert.deepEqual(
    flights.filter((f) => f.number === 'KE2051').map((f) => [f.start, f.end, f.days]),
    [
      ['2026-03-30', '2026-04-01', '13'],
      ['2026-04-08', '2026-04-15', '13'],
    ],
  );
});

test('only identified recurring passenger services with unambiguous endpoints and departure dates survive', async (t) => {
  portal(t, [
    international,
    international.replace('KAL,KE', 'GTI,5Y'),
    international.replace('KAL', 'AAA'),
    international.replace('KE', 'OZ'),
    international.replace('KE2051', 'KE2051F'),
    international.replace('PEK', 'XXX'),
    international.replace('PEK', 'GMP'),
    international.replace('PEK', 'HET'),
    international.replace('GMP,PEK,09:05', 'PEK,GMP,23:05'),
    international.replace('KE2051', 'KE777').replace('2026-10-24', '2026-03-29'),
    'KAL,KE2061,PUS,PEK,22:20,00:05,토,2026-04-27,2026-05-03',
  ]);
  const { flights } = await refreshKorea(subjects);
  assert.deepEqual(
    flights.map((f) => f.number),
    ['KE2051', 'KE1401', 'KE2061'],
  );
  assert.equal(flights[2].start, '2026-05-02');
  assert.equal(flights[2].end, flights[2].start);
  assert.ok(!('days' in flights[2]) && !('arrivalDayOffset' in flights[2]));
});

test('a change in redistribution terms stops the refresh before importing the attachment', async (t) => {
  portal(t, [international], 'restricted');
  await assert.rejects(refreshKorea(subjects), /reuse terms/);
});

test('an incomplete file fails the entire refresh even when the other file is intact', async (t) => {
  portal(t, [international, 'KAL,KE2052']);
  await assert.rejects(refreshKorea(subjects), /Incomplete Korean timetable/);
});

test('invalid operating days cannot silently remove a flight', async (t) => {
  portal(t, [international.replace('월화수목금토일', '0')]);
  await assert.rejects(refreshKorea(subjects), /Invalid Korean timetable/);
});
