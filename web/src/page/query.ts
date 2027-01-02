import { useEffect, useRef, useState } from 'react';
import { isQuery } from '../search/text.ts';
import { markNow, push, replace, type Route, routeNow } from './route.ts';

/** How long a pause in the typing is. A browser refuses a page that rewrites its address with every letter. */
const PAUSE = 250;

/** Puts the text in the address. A search over another page is an entry of its own, so that going back leads there. */
function write(text: string, from?: Route) {
  const { q } = routeNow();
  const next = text.trim();
  if (!isQuery(next) || q === next) return;
  if (q) replace({ q: next }, { ...markNow(), at: undefined, from });
  else push({ q: next }, { over: true, from });
}

/** The text of the field, which lives in the address too. */
export function useQuery() {
  const [query, setQuery] = useState(() => routeNow().q ?? '');
  /** The result that was open before the reader came back. */
  const [opened, setOpened] = useState(() => markNow().at);
  /** The stop that a trip begins at, while the field asks where it goes. */
  const [from, depart] = useState(() => markNow().from);
  /** The field was emptied by hand, so the entry that this leads back to must not fill it. */
  const emptied = useRef(false);
  useEffect(() => {
    const arrive = () => {
      if (!emptied.current) {
        setQuery(routeNow().q ?? '');
        setOpened(markNow().at);
        depart(markNow().from);
      }
      emptied.current = false;
    };
    addEventListener('popstate', arrive);
    return () => removeEventListener('popstate', arrive);
  }, []);
  useEffect(() => {
    if (!query) return;
    const pause = setTimeout(() => write(query, from), PAUSE);
    return () => clearTimeout(pause);
  }, [query, from]);

  const change = (text: string) => {
    setQuery(text);
    setOpened(undefined);
    if (text.trim() || !routeNow().q) return;
    if (markNow().over) {
      emptied.current = true;
      history.back();
    } else replace({});
  };
  /** Opens a page. When it is a result, going back returns to it among the others. */
  const leave = (to: Route, at?: string) => {
    const searching = isQuery(query);
    if (searching) {
      write(query, from);
      replace(routeNow(), { ...markNow(), at });
    }
    push(to, searching ? { found: true } : {});
    setQuery('');
    setOpened(undefined);
    depart(undefined);
  };
  return { query, opened, from, depart, change, leave };
}
