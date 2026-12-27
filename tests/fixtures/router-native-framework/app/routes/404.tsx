/**
 * /404 — styled not-found page (#923): request-time unmatched paths render
 * this page with a 404 status on both dev (Hono) and build (Nitro) runtimes.
 */
import '../components/page-404.tsx';
import { exposeActionCount } from '../store.ts';

export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — not found' };

export function loader(ctx: { responseHeaders: Headers }): void {
  exposeActionCount(ctx.responseHeaders);
}

export default function NotFoundRoute() {
  return <el-404></el-404>;
}
