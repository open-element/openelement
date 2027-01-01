import { expect, test, vi } from 'vitest';

const events: string[] = [];

vi.mock('pagefind', () => ({
  createIndex: () => ({
    errors: [],
    index: {
      addHTMLFile: ({ sourcePath, content }: { sourcePath: string; content: string }) => {
        events.push(`add:${sourcePath}:${content.includes('body-one') ? 'one' : 'two'}`);
        return { errors: [] };
      },
      getFiles: () => ({
        files: [
          {
            path: 'pagefind-entry.json',
            content: new TextEncoder().encode(
              JSON.stringify({ languages: { en: { page_count: 2 } } }),
            ),
          },
          { path: 'pagefind.js', content: new TextEncoder().encode('js') },
          { path: 'pagefind-worker.js', content: new TextEncoder().encode('worker') },
        ],
        errors: [],
      }),
      deleteIndex: () => {},
    },
  }),
  close: () => {},
}));

import { searchFiles } from '../src/search.js';

test('searchFiles reads HTML concurrently but adds documents in deterministic input order', async () => {
  events.length = 0;
  const reads: string[] = [];
  const resolvers = new Map<string, (html: string) => void>();
  const indexing = searchFiles(
    ['/one.html', '/two.html'],
    (path: string) => {
      reads.push(path);
      return new Promise<string>((resolve) => resolvers.set(path, resolve));
    },
    '/',
  );
  await vi.waitFor(() => {
    expect(reads).toEqual(['/one.html', '/two.html']);
  });
  // Resolve the second read first: ordering must come from the input list.
  resolvers.get('/two.html')!('<p>body-two</p>');
  resolvers.get('/one.html')!('<p>body-one</p>');
  const result = await indexing;
  expect(events).toEqual(['add:/one.html:one', 'add:/two.html:two']);
  expect(result.languages).toEqual({ en: { page_count: 2 } });
});
