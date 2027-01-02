import type { LiveNotice } from 'atlas-pipeline/transport/live';
import type { Line } from 'atlas-pipeline/transport/model';
import { lineCoded } from '../../transport/live.ts';
import { useWords } from '../language.ts';
import { LineMark, More, said } from './parts.tsx';
import type { OpenView } from './view.ts';

/** What is wrong on some lines and at the open place, or in the whole network. */
export function Status({ view, lines }: { view: OpenView; lines?: Line[] }) {
  const words = useWords();
  const { transport: l, tag } = words;
  const { net, places, status } = view;
  const feed = net.entry.live.status;
  if (!feed) return null;
  if (!net.has('status') || status.failed) return <p className="rail-note">{l.noStatus}</p>;
  if (!status.value) return null;

  const ids = lines && new Set(lines.map(({ id }) => id));
  const about = ({ lines: codes = [] }: LiveNotice) => codes.flatMap((code) => lineCoded(net, 'status', code) ?? []);
  const here = status.value.notices.filter((notice) => {
    if (notice.place) return places.length ? places.includes(notice.place) : notice.kind === 'lift' && !lines;
    return !ids || !notice.lines?.length || about(notice).some(({ id }) => ids.has(id));
  });
  const normal = here.filter((notice) => notice.normal);
  const wrong = here.filter((notice) => notice.kind === 'service' && !notice.normal);
  const lifts = here.filter(({ kind }) => kind === 'lift');
  const crowd = here.find(({ kind }) => kind === 'crowd');
  const time = new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeStyle: 'short', timeZone: net.entry.timezone });
  const summary = [
    ...(wrong.length ? [String(wrong.length)] : []),
    ...(normal.length ? [lines?.length === 1 ? l.normal : l.normalOn(normal.length)] : []),
    ...(!wrong.length && !normal.length ? [l.noNotice] : []),
    ...(crowd?.level ? [l.levels[crowd.level]] : []),
  ];
  return (
    <More title={[l.status, ...summary].join(' · ')} open={wrong.length > 0}>
      {wrong.map((notice, i) => (
        <p key={i}>
          {about(notice).map((line) => (
            <LineMark key={line.id} line={line} />
          ))}{' '}
          {said(notice.text, words)}
          {notice.published && <small> {time.format(notice.published)}</small>}
        </p>
      ))}
      {lifts.length > 0 && <h2>{l.lifts}</h2>}
      {lifts.map((notice, i) => (
        <p key={i}>{[net.place(notice.place)?.[words.field], said(notice.text, words)].filter(Boolean).join(' · ')}</p>
      ))}
      <p className="credit">
        {time.format(status.value.updated)}
        {feed.url && (
          <>
            {' · '}
            <a href={feed.url} target="_blank" rel="noopener">
              {l.source}
            </a>
          </>
        )}
      </p>
    </More>
  );
}
