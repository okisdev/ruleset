import { cloudflare } from '@cloudflare/vite-plugin';
import { mokieaInspect } from '@mokiea/inspect/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite-plus';
import { iconBatches } from './icons.ts';

export default defineConfig({
  plugins: [react(), mokieaInspect({ inject: false }), cloudflare(), iconBatches()],
  json: { namedExports: false, stringify: true },
  worker: { format: 'es' },
});
