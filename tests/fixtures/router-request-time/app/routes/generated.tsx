/**
 * M11-2 static generated page (SSG): a direct page renders the generated
 * function island host; the default render mode is `static`.
 */
import type { PageProps } from '@openelement/router';
import '../components/generated-page-card.tsx';

export const head = { title: 'request-time fixture — generated page' };

export function loader() {
  return {
    title: 'Generated page — SSG',
    dataNote: 'prerendered note',
    count: 2,
    enabled: true,
  };
}

export default function GeneratedRoute({ data }: PageProps<typeof loader>) {
  const pageData = data!;
  const title = pageData.title ?? '';
  const dataNote = pageData.dataNote ?? '';
  const count = pageData.count ?? 0;
  const enabled = pageData.enabled ?? false;
  return (
    <generated-page-card
      title={title}
      dataNote={dataNote}
      count={count}
      enabled={enabled}
    ></generated-page-card>
  );
}
