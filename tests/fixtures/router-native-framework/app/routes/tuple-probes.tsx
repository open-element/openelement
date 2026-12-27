/**
 * /tuple-probes — DYNAMIC probe page for the effective submission tuple
 * matrix (#1339 §5).
 */
import { redirect } from '@openelement/router';
import '../components/page-tuple-probes.tsx';
import { exposeActionCount, noteStore } from '../store.ts';

export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — tuple probes' };

export function loader(ctx: { responseHeaders: Headers }): void {
  exposeActionCount(ctx.responseHeaders);
}

export function action(ctx: { formData: FormData; responseHeaders: Headers }): never {
  noteStore.recordAction(String(ctx.formData.get('intent') ?? ''));
  exposeActionCount(ctx.responseHeaders);
  throw redirect('/tuple-probes?sent=1');
}

export default function TupleProbesRoute() {
  return <tuple-probes-page></tuple-probes-page>;
}
