/**
 * /404 — styled not-found page (#923): request-time unmatched paths render
 * this page with a 404 status on both dev (Hono) and build runtimes.
 */
import '../components/page-404.tsx';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — not found' };

export default function Route404() {
  return <el-404></el-404>;
}
