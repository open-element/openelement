/**
 * Build the app served at `/sub/` for the base-path and light-probe browser
 * cases. The full gate checks the root app's zero-island output before this
 * build writes the `/sub/` output to `dist-public/`.
 */
import process from 'node:process';
import { createBuilder } from 'vite';

const builder = await createBuilder({
  root: process.cwd(),
  configFile: 'vite.base-path.config.ts',
});
await builder.buildApp();
