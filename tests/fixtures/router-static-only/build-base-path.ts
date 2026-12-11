/**
 * Build the app served at `/sub/` for the base-path and light-probe browser
 * cases. The full gate checks the root app's zero-island output before this
 * build replaces `dist/`.
 */
import { buildApp } from '@openelement/router/vite';

await buildApp({ configFile: 'vite.base-path.config.ts' });
