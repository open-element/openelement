/**
 * /playground — DYNAMIC page (#1339 §5B) hosting the enhancement-guard probes.
 */
import '../components/page-playground.tsx';
import { exposeActionCount } from '../store.ts';

export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — playground' };

export function loader(ctx: { responseHeaders: Headers }): void {
  exposeActionCount(ctx.responseHeaders);
}

export default function PlaygroundRoute() {
  return <playground-page></playground-page>;
}
