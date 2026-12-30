
export default function NestedDocsPage() {
  return (
    <main>
      <h1>Nested static route page</h1>
      <p>Prerendered nested page under app/routes/docs/nested-page.tsx.</p>
    </main>
  );
}

export const head = { title: 'static-only fixture — nested docs' };
