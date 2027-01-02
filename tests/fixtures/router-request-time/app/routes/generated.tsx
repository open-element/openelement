import type { PageProps } from '@openelement/router';
import GeneratedPageCard from '../components/generated-page-card.tsx';

interface GeneratedLoaderData {
  title: string;
  dataNote: string;
  count: number;
  enabled: boolean;
}

export const head = { title: 'request-time fixture — generated page' };

export function loader(): GeneratedLoaderData {
  return {
    title: 'Generated page — SSG',
    dataNote: 'prerendered note',
    count: 2,
    enabled: true,
  };
}

export default function GeneratedRoute({ data }: PageProps<GeneratedLoaderData>) {
  const page = data ?? { title: '', dataNote: '', count: 0, enabled: false };
  return (
    <GeneratedPageCard
      title={page.title}
      dataNote={page.dataNote}
      count={page.count}
      enabled={page.enabled}
    />
  );
}
