/**
 * /notes — DYNAMIC list: the loader lists all notes from the module-level store
 * on every request.
 */
import type { PageProps } from '@openelement/router';
import '../../components/page-notes-index.tsx';
import { exposeActionCount, noteStore } from '../../store.ts';

interface NotesData {
  rows: Array<{ id: string; title: string; href: string }>;
  count: number;
}

export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — notes' };

export function loader(ctx: { responseHeaders: Headers }): NotesData {
  exposeActionCount(ctx.responseHeaders);
  const notes = noteStore.list();
  return {
    rows: notes.map((note) => ({
      id: note.id,
      title: note.title,
      href: `/notes/${note.id}`,
    })),
    count: notes.length,
  };
}

export default function NotesRoute({ data }: PageProps<typeof loader>) {
  const rows = data?.rows ?? [];
  const countText = `note-count=${data?.count ?? 0}`;
  const intentText = `intent=${noteStore.lastIntent()}`;
  return (
    <notes-index rows={rows} countText={countText} intentText={intentText}></notes-index>
  );
}
