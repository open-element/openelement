import type { LoaderContext, PageProps } from '@openelement/router';
import StyledBadge from '../../components/styled-badge.tsx';
import StyledPageBody from '../../components/styled-page-body.tsx';

interface StyledLoaderData {
  id: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — styled' };

export function loader(ctx: LoaderContext): StyledLoaderData {
  return { id: ctx.params.id ?? '' };
}

export default function StyledRoute({ data }: PageProps<StyledLoaderData>) {
  return (
    <main id="styled-page-main" class="styled-page">
      <h1>styled page host</h1>
      <StyledPageBody idText={`id=${data?.id ?? ''}`} hydrate="none" />
      <StyledBadge hydrate="none" />
    </main>
  );
}
