import { fileURLToPath } from 'node:url';

const assets = fileURLToPath(new URL('./dist-public', import.meta.url));

export default defineNitroConfig({
  compatibilityDate: '2026-11-30',
  serverDir: 'server',
  cloudflare: { nodeCompat: true, wrangler: { name: 'oe-mixed-quote' } },
  publicAssets: [{ dir: assets }],
  modules: [
    ({ options }) => {
      options.publicAssets = options.publicAssets.filter(({ dir }) => dir === assets);
    },
  ],
});
