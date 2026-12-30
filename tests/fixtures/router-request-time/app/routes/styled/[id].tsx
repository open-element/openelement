// /styled/:id — ordinary request-time route (render mode 'dynamic').
import type { PageProps } from '@openelement/router';
// Server-only LIGHT page (S-C1.4, #1609): nothing but this route imports it, so
// every sheet below must be discovered from the SERVER-rendered module graph. The
// nested badge is reached through the package.json `imports` alias `#app/*`.
import '#app/components/styled-badge.tsx';

/**
 * A SERVER FUNCTION PAGE that DECLARES its own sheet (F16).
 */
export const openElement = ({
  tag: 'styled-page',
  root: 'light',
  styles: ['../../components/page-styled.css'],
});

interface StyledData {
  id: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — styled' };

export function loader(ctx: { params: Record<string, string> }): StyledData {
  return { id: ctx.params.id ?? '' };
}

export default function StyledPage({ data }: PageProps<typeof loader>) {
  const props = { idText: `id=${data!.id}` };
  return (
    <main id="styled-page-main" class="styled-page">
      <h1>styled page host</h1>
      <p id="styled-page-id" class="styled-shared">
        {props.idText}
      </p>
      <styled-badge></styled-badge>
    </main>
  );
}
