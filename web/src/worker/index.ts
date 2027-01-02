import type { InferEnv } from 'cf/config';
import type config from '../../cloudflare.config.ts';
import networks from '../../../dist/live.json' with { type: 'json' };
import { handleContacts, isContactsPath } from './carddav.ts';
import { iconAsset } from './icons.ts';
import { LICENSE } from './license.ts';
import { isWithinLimit } from './limit.ts';
import { handleLive, isLivePath } from './live.ts';
import { handleLookup, isLookupPath } from './lookup.ts';
import { SECURITY_PATH, securityText } from './security.ts';
import { handleTile } from './tiles.ts';

type Env = InferEnv<typeof config.worker>;

function artifactPath(raw: string): string | undefined {
  try {
    const segments = raw.split('/').map(decodeURIComponent);
    if (segments.some((segment) => !segment || segment === '.' || segment === '..' || /[/\\%\p{Cc}]/u.test(segment))) {
      return;
    }
    return segments.join('/');
  } catch {
    return;
  }
}

function contentType(path: string): string {
  if (path.endsWith('.list') || path.endsWith('.txt')) return 'text/plain; charset=utf-8';
  if (path.endsWith('.yaml')) return 'text/yaml; charset=utf-8';
  if (path.endsWith('.json')) return 'application/json; charset=utf-8';
  if (path.endsWith('.svg')) return 'image/svg+xml';
  if (path.endsWith('.png')) return 'image/png';
  if (path.endsWith('.vcf')) return 'text/vcard; charset=utf-8';
  return 'application/octet-stream';
}

/** What is wrong in a network, as a deployment last saw it. It is too old to show after some minutes. */
const observed = /^catalog\/transport\/[^/]+\/status\.json$/;

const MESSAGES = { 404: 'Not found', 405: 'Method not allowed', 429: 'Too many requests' };

function errorResponse(method: string, status: keyof typeof MESSAGES): Response {
  const headers = new Headers({
    'Access-Control-Allow-Origin': '*',
    'Content-Type': 'text/plain; charset=utf-8',
  });
  if (status === 405) headers.set('Allow', 'GET, HEAD');
  if (status === 429) headers.set('Retry-After', '60');
  return new Response(method === 'HEAD' ? null : MESSAGES[status], { status, headers });
}

async function answer(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
  const { method } = request;
  const { pathname } = new URL(request.url);
  const contacts = isContactsPath(request.url);
  const live = isLivePath(pathname);
  if ((contacts || live || isLookupPath(pathname)) && !(await isWithinLimit(request, env.LIMITER)))
    return errorResponse(method, 429);
  if (contacts) return handleContacts(request, env.ASSETS);
  if (method !== 'GET' && method !== 'HEAD') return errorResponse(method, 405);

  if (live) return handleLive(request, networks, context);
  if (pathname.startsWith('/tiles/')) return handleTile(request, env.GROUND, context, env.ASSETS);
  if (isLookupPath(pathname)) return handleLookup(request, env.ASSETS);
  if (pathname === SECURITY_PATH)
    return new Response(method === 'HEAD' ? null : securityText(), {
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  if (pathname.startsWith('/assets/')) {
    const asset = await env.ASSETS.fetch(request);
    /* A page and its files can come from two deployments for a moment, and a miss must not outlive that. */
    if (!asset.ok && asset.status !== 304) return errorResponse(method, 404);
    const response = new Response(asset.body, asset);
    response.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    return response;
  }

  const route = /^https?:\/\/[^/?#]+\/latest\/([^?#]+)/.exec(request.url);
  if (!route) return errorResponse(method, 404);
  const path = artifactPath(route[1]);
  if (!path) return errorResponse(method, 404);

  const icon = path.startsWith('icons/');
  const asset = icon
    ? await iconAsset(request, env.ASSETS, path.slice('icons/'.length)).catch(() => undefined)
    : await env.ASSETS.fetch(request);
  if (!asset)
    return new Response(null, {
      status: 503,
      headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
    });
  if (!asset.ok && asset.status !== 304) return errorResponse(method, 404);
  const response = new Response(asset.body, asset);
  response.headers.set('Access-Control-Allow-Origin', '*');
  response.headers.set(
    'Cache-Control',
    observed.test(path) ? 'no-store' : icon ? 'public, max-age=86400' : 'public, max-age=300',
  );
  response.headers.set('Content-Type', contentType(path));
  response.headers.set('Link', LICENSE);
  if (path.endsWith('.svg')) {
    response.headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
  }
  return response;
}

export default {
  async fetch(request, env, context) {
    const response = await answer(request, env, context);
    response.headers.set('Strict-Transport-Security', 'max-age=31536000');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    return response;
  },
} satisfies ExportedHandler<Env>;
