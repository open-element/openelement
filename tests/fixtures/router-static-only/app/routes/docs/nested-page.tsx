import { definePage } from '@openelement/router';

export function NestedDocsPage() {
  return (
    <main>
      <h1>Nested static route page</h1>
      <p>Prerendered nested page under app/routes/docs/nested-page.tsx.</p>
    </main>
  );
}

export default definePage(NestedDocsPage, {
  head: { title: 'static-only fixture — nested docs' },
});
