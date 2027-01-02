import { request as ask } from '@okisdev/foundation';
import type { LiveKeys, LiveKind } from 'atlas-pipeline/transport/model';
import { formats } from './formats/index.ts';

const route = /^\/live\/([^/]+)\/(?:(boards|trains)\/([^/]+)|status)$/;

/** These count as answers, because only a feed that is busy or out of reach is asked again. */
const broken = Array.from({ length: 100 }, (_, i) => 500 + i);

export const isLivePath = (pathname: string) => pathname.startsWith('/live/');

/** The feed behind an address, if the networks have it and know the key. */
function feedAt(pathname: string, networks: LiveKeys) {
  const found = route.exec(pathname);
  if (!found) return;
  const [, network, kind = 'status', key] = found;
  const feed = networks[network]?.[kind as LiveKind];
  const format = feed && formats[feed.format];
  const known = feed?.keys ?? [];
  if (!format || (key !== undefined && !known.includes(key))) return;
  return { format, keys: key === undefined ? known : [key] };
}

export async function handleLive(request: Request, networks: LiveKeys, context: ExecutionContext): Promise<Response> {
  const { origin, pathname } = new URL(request.url);
  const feed = feedAt(pathname, networks);
  if (!feed) return new Response(null, { status: 404 });
  const { format, keys } = feed;
  const head = request.method === 'HEAD';
  const address = origin + pathname;
  const cache = typeof caches === 'undefined' ? undefined : caches.default;
  try {
    const stored = await cache?.match(address).catch(() => undefined);
    if (stored) return new Response(head ? null : stored.body, stored);
    if (head) return new Response(null, { headers: { 'Content-Type': 'application/json' } });
    const answer = await ask(format.source(keys), {
      within: 5500,
      attempts: 2,
      accept: broken,
      limit: 256 * 1024,
      redirects: 'refuse',
      signal: request.signal,
    });
    if (answer.status !== 200) throw new Error('No answer from the feed');
    const response = Response.json(format.read(answer, keys, Date.now()), {
      headers: { 'Cache-Control': `public, max-age=${format.seconds}` },
    });
    if (cache) context.waitUntil(cache.put(address, response.clone()).catch(() => undefined));
    return response;
  } catch {
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '30' } });
  }
}
