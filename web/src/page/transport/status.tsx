import { titleOf } from 'atlas-pipeline/languages';
import type { Line } from 'atlas-pipeline/transport/model';
import { linesOf, noticesOf } from '../../transport/live.ts';
import { useWords } from '../language.ts';
import { LineMark, said } from './parts.tsx';
import type { OpenView } from './view.ts';

export function Status({ view, lines }: { view: OpenView; lines?: Line[] }) {
  const words = useWords();
  const { transport: l, tag } = words;
  const { net, places, status } = view;
  if (!status.value) return null;
  const { normal, wrong, lifts, crowd } = noticesOf(net, places, status.value, lines);
  const time = new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeStyle: 'short', timeZone: net.entry.timezone });
  const { url } = net.entry.live.status!;
  const summary = [
    normal.length > 0 && (lines?.length === 1 ? l.normal : l.normalOn(normal.length)),
    !wrong.length && !normal.length && l.noNotice,
    crowd?.level && l.levels[crowd.level],
  ].filter(Boolean);
  return (
    <>
      {summary.length > 0 && <p className="note">{summary.join(' · ')}</p>}
      <div className="notices">
        {wrong.map((notice, i) => (
          <p key={i}>
            {linesOf(net, notice).map((line) => (
              <LineMark key={line.id} line={line} />
            ))}{' '}
            {said(notice.text, words)}
            {notice.published && <small> {time.format(notice.published)}</small>}
          </p>
        ))}
      </div>
      {lifts.length > 0 && <h2>{l.lifts}</h2>}
      <div className="notices">
        {lifts.map((notice, i) => (
          <p key={i}>
            {[titleOf(net.place(notice.place), words.tag), said(notice.text, words)].filter(Boolean).join(' · ')}
          </p>
        ))}
      </div>
      <p className="credit">
        {time.format(status.value.updated)}
        {url && (
          <>
            {' · '}
            <a href={url} target="_blank" rel="noopener">
              {l.source}
            </a>
          </>
        )}
      </p>
    </>
  );
}
