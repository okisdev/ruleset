import type { PageDirectory as Directory } from 'atlas-pipeline/formats';
import type { Net } from 'atlas-pipeline/transport/net';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import type { Hit } from '../search/hit.ts';
import { useNamesIn } from './data.ts';
import type { Route } from './route.ts';
import { createSearch, ranked } from '../search/index.ts';
import { isAddress, type Live, liveReader } from '../search/live.ts';
import { institutionsAt, organizationNames, readNumberTable, readTable, stationNames } from '../search/read.ts';
import { isQuery } from '../search/text.ts';
import { hitsIn, insideFirst, numberedIn, tripHits } from '../search/transport.ts';
import { namesIn } from '../transport/data.ts';

export interface Found {
  /** The text that the hits answer. */
  text: string;
  hits: Hit[];
  /** The hits still answer an earlier text, until a file arrives. */
  pending: boolean;
  /** Why there are no hits yet, or no more of them. */
  state?: 'looking' | 'wide' | 'failed';
  retry: () => void;
}

const NONE: Hit[] = [];

/**
 * Answers the text as it is typed. What needs a file joins the rest when it arrives, and until then the last answer
 * stays. The open network answers first, and alone when the text says where a trip from one of its stops goes.
 */
export function useFound(
  directory: Directory | undefined,
  query: string,
  network?: string,
  net?: Net,
  from?: Route,
): Found | undefined {
  const text = useDeferredValue(query);
  const search = useMemo(() => directory && createSearch(directory), [directory]);
  const read = useMemo(
    () =>
      directory &&
      liveReader(directory, {
        readTable,
        readNumberTable,
        institutionsAt,
        organizationNames,
        stationNames,
        transportNames: namesIn,
        tripHits,
        network,
      }),
    [directory, network],
  );
  const known = useMemo(() => (search && isQuery(text) ? search(text) : NONE), [search, text]);
  const inside = useMemo(() => (net && isQuery(text) ? hitsIn(net, text, from) : NONE), [net, text, from]);
  const names = useNamesIn(text, Boolean(known.length || inside.length));
  const ask = useMemo(() => (isQuery(text) && !from ? read?.(text) : undefined), [read, text, from]);
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ ask: typeof ask; live: Live | 'failed' }>();
  useEffect(() => {
    if (!ask) return setAnswer(undefined);
    let left = false;
    const settle = (live: Live | 'failed') => left || setAnswer({ ask, live });
    ask().then(settle, () => settle('failed'));
    return () => {
      left = true;
    };
  }, [ask, attempt]);

  const settled = !ask || answer?.ask === ask;
  /* An address reads as a name too, `99.9` as one with 99 in it, so nothing stands in for the answer of its file. */
  const address = Boolean(ask) && isAddress(text);
  /* So does the number of a train, which the page has to know before it can lead there. */
  const train = !settled && Boolean(directory && numberedIn(directory.transport, text).length);
  const pending = names.pending || (!settled && (!(known.length || inside.length) || address || train));
  /* Until then the answer to an earlier text fills in. */
  const live = ask && (settled || pending) ? answer?.live : undefined;
  const hits = useMemo(() => {
    if (from) return inside;
    if (train) return NONE;
    const files = Array.isArray(live) && live.length ? live : undefined;
    const world = files ? ranked([...files, ...known]) : address && live !== 'wide' ? NONE : known;
    return insideFirst(inside, world);
  }, [live, known, inside, address, train, from]);
  if (!directory || !isQuery(text)) return undefined;
  const state = hits.length
    ? undefined
    : pending
      ? 'looking'
      : typeof live === 'string'
        ? live
        : names.failed
          ? 'failed'
          : undefined;
  const retry = () => {
    setAnswer(undefined);
    setAttempt(attempt + 1);
    names.retry();
  };
  return { text, hits, pending, state, retry };
}
