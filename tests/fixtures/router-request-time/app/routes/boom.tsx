import type { ActionContext, ErrorBoundaryProps } from '@openelement/router';
import BoomPage from '../components/page-boom.tsx';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — boom' };

export function loader(): never {
  throw new Error('boom-loader');
}

export async function action(ctx: ActionContext): Promise<never> {
  await ctx.formData();
  throw new Error('boom-action');
}

export function ErrorBoundary(_props: ErrorBoundaryProps) {
  return (
    <main id="boom-boundary">
      <h1>500 Internal Server Error</h1>
      <p>boom boundary</p>
    </main>
  );
}

export default function BoomRoute() {
  return <BoomPage />;
}
