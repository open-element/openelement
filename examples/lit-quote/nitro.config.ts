import { fileURLToPath } from 'node:url';

const assets = fileURLToPath(new URL('./dist-public', import.meta.url));

export default defineNitroConfig({
  compatibilityDate: '2026-08-31',
  serverDir: 'server',
  publicAssets: [{ dir: assets }],
  modules: [
    ({ options }) => {
      options.publicAssets = options.publicAssets.filter(({ dir }) => dir === assets);
    },
  ],
});
