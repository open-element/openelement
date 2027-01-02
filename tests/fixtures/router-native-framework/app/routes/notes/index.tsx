/**
 * /notes — DYNAMIC list: the loader lists all notes from the module-level store
 * on every request.
 */
import type { LoaderContext, PageProps } from '@openelement/router';
import NoteCounter from '../../components/note-counter';
import { noteStore } from '../../store.ts';

interface NotesData {
  rows: Array<{ id: string; title: string; href: string }>;
  count: number;
}

export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — notes' };

export function loader(_ctx: LoaderContext): NotesData {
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

export default function NotesRoute({ data }: PageProps<NotesData>) {
  const rows = data?.rows ?? [];
  return (
    <main>
      <h1>app-flow-native notes</h1>
      <p id='note-count'>{`note-count=${data?.count ?? 0}`}</p>
      <p id='last-intent'>{`intent=${noteStore.lastIntent()}`}</p>
      <a id='new-note' href='/notes/new'>
        New note
      </a>
      <ul>
        {rows.map((note) => (
          <li key={note.id}>
            <a href={note.href}>{note.title}</a>
          </li>
        ))}
      </ul>
      <NoteCounter />
    </main>
  );
}
