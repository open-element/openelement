/**
 * /boom — DYNAMIC page whose loader always throws a plain Error: the generated
 * entry answers status 500 (ADR-0121 §7 failure channel). The counter channel
 * header is set before the throw, so the 500 response carries x-action-count.
 */
import '../components/page-boom.tsx';
import { exposeActionCount } from '../store.ts';

export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — boom' };

export function loader(ctx: { responseHeaders: Headers }): never {
  exposeActionCount(ctx.responseHeaders);
  throw new Error('boom-loader');
}

export default function BoomRoute() {
  return <boom-page boomNormal={1} boomError={0}></boom-page>;
}
