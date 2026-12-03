/**
 * The `/sub/` build driver (merged from the former router-base-path fixture,
 * Alpha18 fixtures reducibility S3).
 *
 * `buildApp` reads `vite.base-path.config.ts` instead of the default
 * `vite.config.ts`; everything else is the same Vite build the CLI runs. The
 * root build (`build` script) must run first: it emits the zero-island output
 * `check:zero-island` asserts over, and this build replaces `dist/` with the
 * base-path output the e2e suite reads.
 */
import { buildApp } from '@openelement/router/vite';

await buildApp({ configFile: 'vite.base-path.config.ts' });
