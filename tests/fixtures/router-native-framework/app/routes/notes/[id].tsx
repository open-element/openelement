/**
 * /notes/:id — DYNAMIC detail page: loader reads the note and the PRG flashes
 * from the request URL; an unknown note id returns a clean 404 HTML response.
 */
import type { LoaderContext, PageProps, RouteHead } from '@openelement/router';
import { missingNoteResponse } from '../../not-found-response.ts';
import { type Note, noteStore } from '../../store.ts';

interface DetailData {
  note: Note;
  created: string;
  updated: string;
}

export const render = 'dynamic';

export function loader(ctx: LoaderContext): DetailData | Response {
  const id = ctx.params.id ?? '';
  const note = noteStore.get(id);
  if (!note) return missingNoteResponse(`note not found: ${id}`);
  return {
    note,
    created: ctx.searchParams.get('created') ?? '',
    updated: ctx.searchParams.get('updated') ?? '',
  };
}

export function head({
  data,
  params,
}: {
  data?: DetailData;
  params: Readonly<Record<string, string>>;
}): RouteHead {
  const id = params.id ?? '';
  return {
    title: `app-flow-native fixture — ${data?.note.title ?? 'note'}`,
    canonical: `https://fixture.example.test/notes/${id}`,
    alternates: [
      { href: `https://fixture.example.test/notes/${id}`, hreflang: 'en' },
      { href: `https://fixture.example.test/zh/notes/${id}`, hreflang: 'zh' },
    ],
  };
}

export default function NoteDetailRoute({ data }: PageProps<DetailData>) {
  const note = data!.note;
  return (
    <main>
      <h1 id='note-title'>{note.title}</h1>
      <p id='note-id'>{`id=${note.id}`}</p>
      <p id='note-body'>{note.body}</p>
      <a id='edit-link' href={`/notes/${note.id}/edit`}>
        Edit
      </a>
      <a id='back-to-notes' href='/notes'>
        All notes
      </a>
      <p id='flash-created'>{`created=${data!.created}`}</p>
      <p id='flash-updated'>{`updated=${data!.updated}`}</p>
      <p id='last-intent'>{`intent=${noteStore.lastIntent()}`}</p>
    </main>
  );
}
