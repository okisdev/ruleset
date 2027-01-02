import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'atlas',
    compatibilityDate: '2026-11-25',
    entrypoint: './src/worker/index.ts',
    /* Installed profiles, apps and CardDAV accounts keep the address they were set up with. */
    domains: ['atlas.harisfox.com', 'ruleset.harisfox.com'],
    workersDev: false,
    /* The Worker sets the headers of these files. It also answers every path without a file. */
    assets: { runWorkerFirst: ['/latest/*', '/assets/*', '/live/*'] },
    env: {
      ASSETS: bindings.assets(),
      GROUND: bindings.r2({ name: 'atlas-ground' }),
      /* A phone that reads every card of an address book one by one stays below it. */
      LIMITER: bindings.rateLimit({ namespace: '7301', simple: { limit: 300, period: 60 } }),
    },
  },
});
