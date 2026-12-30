/**
 * /notes/:id — DYNAMIC detail page: loader reads the note and the PRG flashes
 * from the request URL; unknown ids throw notFound() from the loader.
 */
import { notFound, type PageProps } from '@openelement/router';
import '../../components/page-note-detail.tsx';
import { exposeActionCount, type Note, noteStore } from '../../store.ts';

interface DetailData {
  note: Note;
  created: string;
  updated: string;
}

export const render = 'dynamic';

export function loader(ctx: {
  params: Record<string, string>;
  request: Request;
  responseHeaders: Headers;
}): DetailData {
  exposeActionCount(ctx.responseHeaders);
  const note = noteStore.get(ctx.params.id ?? '');
  if (!note) notFound(`note not found: ${ctx.params.id ?? ''}`);
  ctx.responseHeaders.set('x-note-count', String(noteStore.count()));
  const url = new URL(ctx.request.url);
  return {
    note,
    created: url.searchParams.get('created') ?? '',
    updated: url.searchParams.get('updated') ?? '',
  };
}

export function head({
  data,
  params,
}: {
  data?: DetailData;
  params: Record<string, string>;
}) {
  return {
    title: `app-flow-native fixture — ${data?.note.title ?? 'note'}`,
    canonical: `https://fixture.example.test/notes/${params.id ?? ''}`,
    alternates: [
      {
        href: `https://fixture.example.test/notes/${params.id ?? ''}`,
        hreflang: 'en',
      },
      {
        href: `https://fixture.example.test/zh/notes/${params.id ?? ''}`,
        hreflang: 'zh',
      },
    ],
  };
}

export default function NoteDetailRoute({ data }: PageProps<typeof loader>) {
  const note = data!.note;
  const idText = `id=${note.id}`;
  const titleText = note.title;
  const bodyText = note.body;
  const editHref = `/notes/${note.id}/edit`;
  const createdText = `created=${data!.created}`;
  const updatedText = `updated=${data!.updated}`;
  const intentText = `intent=${noteStore.lastIntent()}`;
  return (
    <notes-id
      idText={idText}
      titleText={titleText}
      bodyText={bodyText}
      editHref={editHref}
      createdText={createdText}
      updatedText={updatedText}
      intentText={intentText}
    ></notes-id>
  );
}
