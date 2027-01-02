import type { LoaderContext, PageProps } from '@openelement/router';
import PanelDynamicPage from '../components/page-panel-dynamic.tsx';

interface PanelData {
  id: string;
}

export const render = 'dynamic';
export const head = { title: 'panel dynamic' };

export function loader(ctx: LoaderContext): PanelData {
  return { id: ctx.searchParams.get('id') ?? '' };
}

export default function PanelDynamicRoute({ data }: PageProps<PanelData>) {
  return <PanelDynamicPage idText={`id=${data?.id ?? ''}`} />;
}
