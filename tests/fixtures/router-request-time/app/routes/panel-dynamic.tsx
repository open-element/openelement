import type { PageProps } from '@openelement/router';
import '../components/page-panel-dynamic.tsx';

interface PanelData { id: string }

export const render = 'dynamic';
export const head = { title: 'panel dynamic' };

export function loader(ctx: { request: Request }): PanelData {
  return { id: new URL(ctx.request.url).searchParams.get('id') ?? '' };
}

export default function PanelDynamicRoute({ data }: PageProps<typeof loader>) {
  const idText = `id=${data!.id}`;
  return <panel-dynamic-page idText={idText}></panel-dynamic-page>;
}
