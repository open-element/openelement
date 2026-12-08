import { expect, test } from 'vitest';
import { assertRejectsIncludes } from '../../../../tests/lib/vitest-asserts.ts';
import { isActionFailure, isOpenElementRedirect } from '@openelement/router';
import { NOTES_HTML_BUDGET_BYTES, NOTES_PAGE_SIZE } from '../../lib/notes-pagination.ts';

// v0.44: route logic lives in app/route-logic/ so tests never evaluate the
// authoring module's compile-time-only decorators. The page component now lives
// in the route module as a server FUNCTION page (execution-plan §19.9), so the
// SSR assertions compile that function through the server-component lane —
// the same lane the build uses, not a hand-built double.
import { compileFunctionPage } from './compile-page.ts';

const {
  createLogoutAction,
  createNoteAction,
  createNotesLoader,
  isFailedSignOutRerender,
  MAX_NOTE_BODY_LENGTH,
  MAX_NOTE_TITLE_LENGTH,
  notesPageProps,
  SIGN_OUT_FORM_ACTION,
} = await import('../route-logic/notes.ts');
type NotesSupabaseClient = import('../route-logic/notes.ts').NotesSupabaseClient;

/** Compile the real notes page FUNCTION once per process (the compiler is pure). */
const renderNotesPageFunction = await compileFunctionPage('../routes/notes.tsx', 'NotesPage');

/** Project loader data through the route's props projector, then serialize. */
function renderNotesPage(data: Record<string, unknown>): Promise<string> {
  return renderNotesPageFunction(
    notesPageProps({
      data: data as never,
      actionData: undefined,
      params: {},
      request: undefined,
      route: { path: '/notes' },
      meta: {},
    }),
  );
}

const USER = { id: 'user-123', email: 'tester@example.com' };

function stubClient(overrides: {
  user?: typeof USER | null;
  notes?: { id: string; title: string; body: string; created_at: string }[];
  selectError?: { message: string } | null;
  insertError?: { message: string } | null;
  onSelect?: (columns: string) => void;
  onOr?: (expression: string) => void;
  onLimit?: (count: number) => void;
  onInsert?: (values: { user_id: string; title: string; body: string }) => void;
}): () => NotesSupabaseClient {
  const {
    user = USER,
    notes = [],
    selectError = null,
    insertError = null,
    onSelect,
    onOr,
    onLimit,
    onInsert,
  } = overrides;
  return () => ({
    auth: {
      getUser: () => Promise.resolve({ data: { user } }),
      getSession: () =>
        Promise.resolve({
          data: { session: { access_token: 'token', expires_at: 2_000_000_000 } },
        }),
    },
    from: () => ({
      select: (columns: string) => {
        onSelect?.(columns);
        const result = { data: notes, error: selectError };
        const query = {
          or(expression: string) {
            onOr?.(expression);
            return query;
          },
          order() {
            return query;
          },
          limit(count: number) {
            onLimit?.(count);
            return query;
          },
          then<TResult1 = typeof result, TResult2 = never>(
            onfulfilled?: ((value: typeof result) => TResult1 | PromiseLike<TResult1>) | null,
            onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
          ) {
            return Promise.resolve(result).then(onfulfilled, onrejected);
          },
        };
        return query;
      },
      insert: (values) => {
        onInsert?.(values);
        return Promise.resolve({ error: insertError });
      },
    }),
  });
}

const ctx = () => ({
  request: new Request('http://localhost/notes'),
  params: {},
  env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'anon' },
  platform: undefined,
  responseHeaders: new Headers(),
  route: { path: '/notes', filePath: 'app/routes/notes.tsx' },
});

function form(title = 'First note', body = 'Hello'): FormData {
  const data = new FormData();
  data.set('title', title);
  data.set('body', body);
  return data;
}

test('notes loader redirects anonymous requests to sign-in (v0.44)', async () => {
  // 0.43 rendered a denied branch; grammar v1 cannot pair a static denied
  // variant with a dynamic authenticated one, so the loader redirects.
  const error = await assertRejectsIncludes(() =>
    createNotesLoader(stubClient({ user: null }))(ctx()),
  );
  expect(isOpenElementRedirect(error)).toBeTruthy();
  expect((error as { location?: string }).location).toEqual('/login');
});

test('notes loader returns the signed-in owner rows', async () => {
  const notes = [{ id: '1', title: 'first', body: 'mine', created_at: '2026-08-17T00:00:00Z' }];
  let selected = '';
  const result = await createNotesLoader(stubClient({ notes, onSelect: (c) => (selected = c) }))(
    ctx(),
  );
  expect(selected).toEqual('id, title, body, created_at');
  expect(result.denied).toEqual(false);
  expect(result.notes).toEqual(notes);
  expect(result.live?.userId).toEqual(USER.id);
  expect(result.live?.accessTokenExpiresAt).toEqual(2_000_000_000);
});

test('notes loader applies a fixed keyset page and emits a stable next cursor', async () => {
  const notes = Array.from({ length: 11 }, (_, index) => ({
    id: `123e4567-e89b-42d3-a456-${String(426614174000 + index).padStart(12, '0')}`,
    title: `note-${index}`,
    body: 'bounded',
    created_at: new Date(Date.UTC(2026, 7, 23, 0, 0, 20 - index)).toISOString(),
  }));
  let limit = 0;
  const first = await createNotesLoader(stubClient({ notes, onLimit: (value) => (limit = value) }))(
    ctx(),
  );
  expect(limit).toEqual(11);
  expect(first.notes?.length).toEqual(10);
  expect(first.nextCursor).toBeTruthy();
  expect(first.nextHref?.startsWith('/notes?cursor=')).toBeTruthy();

  let cursorFilter = '';
  await createNotesLoader(
    stubClient({
      notes: [],
      onOr: (value) => (cursorFilter = value),
    }),
  )({ ...ctx(), request: new Request(`http://localhost${first.nextHref}`) });
  expect(cursorFilter.includes(`created_at.lt.${notes[9].created_at}`)).toBeTruthy();
  expect(cursorFilter.includes(`id.lt.${notes[9].id}`)).toBeTruthy();
});

test('Notes pagination is disabled when the loader supplies no next cursor', async () => {
  const terminal = await renderNotesPage({ denied: false, notes: [] });
  expect(terminal).toContain('<form method="get" action="/notes" hidden>');
  expect(terminal).toContain('<button id="next-notes-page" type="submit" disabled>');
  const next = await renderNotesPage({ denied: false, nextCursor: 'next-note' });
  expect(next).toContain('<form method="get" action="/notes">');
  expect(next).toContain('<button id="next-notes-page" type="submit">');
  expect(next).toContain('name="cursor" value="next-note"');
});

test('Notes page renders the one shared size bound through its page props', async () => {
  // S2-08: the markup's maxlength hints derive from lib/notes-limits.ts via the
  // route props projector (the server function-component grammar admits
  // `props.<field>`, not an imported constant).
  const html = await renderNotesPage({ denied: false, notes: [] });
  expect(html).toContain(`maxlength="${MAX_NOTE_TITLE_LENGTH}"`);
  expect(html).toContain(`maxlength="${MAX_NOTE_BODY_LENGTH}"`);
});

test('bounded Notes page stays under its SSR budget at database maxima', async () => {
  const notes = Array.from({ length: NOTES_PAGE_SIZE }, (_, index) => ({
    id: `123e4567-e89b-42d3-a456-${String(426614174000 + index).padStart(12, '0')}`,
    title: 't'.repeat(MAX_NOTE_TITLE_LENGTH),
    body: '&<>"'.repeat(MAX_NOTE_BODY_LENGTH / 4),
    created_at: new Date(Date.UTC(2026, 7, 23, 0, 0, 20 - index)).toISOString(),
  }));
  const html = await renderNotesPage({ denied: false, notes });
  // renderToString throws on a render error; the retired result object's
  // `errors` field it used to assert on was a hardcoded empty array.
  const bytes = new TextEncoder().encode(html).byteLength;
  expect(bytes <= NOTES_HTML_BUDGET_BYTES, `${bytes} > ${NOTES_HTML_BUDGET_BYTES}`).toBeTruthy();
});

test('authenticated SSR places the user JWT only on the one-shot Realtime handoff', async () => {
  const token =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTEyMyIsInJvbGUiOiJhdXRoZW50aWNhdGVkIn0.signature';
  const html = await renderNotesPage({
    denied: false,
    notes: [],
    live: {
      url: 'https://example.supabase.co',
      anonKey: 'public-anon-key',
      userId: USER.id,
      accessToken: token,
    },
  });
  // renderToString throws on a render error (the retired `errors` field was []).
  expect(html.split(token).length - 1).toEqual(1);
  expect(html.includes(`livetoken="${token}"`), html).toBeTruthy();
  expect(html.includes(`data-ssr-props="${token}`)).toEqual(false);
});

test('create note rejects anonymous writes with 401', async () => {
  const result = await createNoteAction(stubClient({ user: null }))({ ...ctx(), formData: form() });
  expect(isActionFailure(result)).toBeTruthy();
  expect(result.status).toEqual(401);
});

test('create note validates required and bounded input', async () => {
  const action = createNoteAction(stubClient({}));
  for (const data of [
    form('   ', 'body'),
    form('x'.repeat(MAX_NOTE_TITLE_LENGTH + 1), 'body'),
    form('title', 'x'.repeat(MAX_NOTE_BODY_LENGTH + 1)),
  ]) {
    const result = await action({ ...ctx(), formData: data });
    expect(isActionFailure(result)).toBeTruthy();
    expect(result.status).toEqual(422);
  }
});

test('note bounds count characters, matching the SQL char_length contract', async () => {
  // S2-08: the database counts code points. A 120-emoji title is 120
  // characters (240 UTF-16 units) and must be accepted; 121 must be rejected.
  const accept = createNoteAction(stubClient({}));
  await assertRejectsIncludes(() =>
    accept({
      ...ctx(),
      formData: form(
        '\u{1F600}'.repeat(MAX_NOTE_TITLE_LENGTH),
        '\u{1F600}'.repeat(MAX_NOTE_BODY_LENGTH),
      ),
    }),
  );
  const reject = createNoteAction(stubClient({}));
  for (const data of [
    form('\u{1F600}'.repeat(MAX_NOTE_TITLE_LENGTH + 1), 'body'),
    form('title', '\u{1F600}'.repeat(MAX_NOTE_BODY_LENGTH + 1)),
  ]) {
    const result = await reject({ ...ctx(), formData: data });
    expect(isActionFailure(result)).toBeTruthy();
    expect(result.status).toEqual(422);
  }
});

test('create note stamps the authenticated owner and redirects with PRG', async () => {
  let inserted: { user_id: string; title: string; body: string } | undefined;
  const action = createNoteAction(stubClient({ onInsert: (values) => (inserted = values) }));
  const error = await assertRejectsIncludes(() =>
    action({ ...ctx(), formData: form(' Title ', ' Body ') }),
  );
  expect(isOpenElementRedirect(error)).toBeTruthy();
  expect(inserted).toEqual({ user_id: USER.id, title: 'Title', body: 'Body' });
});

test('create note returns database/RLS errors as 422 without redirecting', async () => {
  const action = createNoteAction(stubClient({ insertError: { message: 'row level security' } }));
  const result = await action({ ...ctx(), formData: form() });
  expect(isActionFailure(result)).toBeTruthy();
  expect(result.status).toEqual(422);
  expect(result.data?.error).toEqual('row level security');
});

test('failed sign-out renders a retry from request context and keeps later requests protected', async () => {
  const logout = createLogoutAction((_env, _request, headers) => {
    headers.append('set-cookie', 'auth=; Max-Age=0');
    return {
      auth: { signOut: () => Promise.resolve({ error: { message: 'Private provider detail' } }) },
    };
  });
  const request = new Request(new URL(SIGN_OUT_FORM_ACTION, 'http://localhost'), {
    method: 'POST',
  });
  const context = { ...ctx(), request };
  context.responseHeaders.set('x-request-id', 'id');
  context.responseHeaders.append('set-cookie', 'other=keep');
  const result = await logout(context);
  expect(isActionFailure(result)).toBe(true);
  expect(result.status).toBe(409);
  expect(context.responseHeaders.getSetCookie()).toEqual(['other=keep']);
  expect(context.responseHeaders.get('x-request-id')).toBe('id');
  // The failure re-render is recognised from the request itself: the loader
  // must not construct an Auth client at all.
  const reRendered = await createNotesLoader(() => {
    throw new Error('the failed sign-out re-render must not call Auth');
  })(context);
  expect(reRendered).toEqual({ denied: true });
  const html = await renderNotesPageFunction(
    notesPageProps({ ...context, data: reRendered, actionData: result.data, meta: {} }),
  );
  expect(html).toContain('role="alert">Could not sign out. Try again.');
  expect(html).toContain('Sign out');
  expect(html).not.toContain('Private provider detail');
  // A later fresh GET carries no POST re-render signal: normal authentication
  // redirects an anonymous visitor to sign-in.
  const redirect = await assertRejectsIncludes(() =>
    createNotesLoader(stubClient({ user: null }))({
      ...ctx(),
      request: new Request(new URL(SIGN_OUT_FORM_ACTION, 'http://localhost')),
    }),
  );
  expect(isOpenElementRedirect(redirect) && redirect.location).toBe('/login');
});

test('the sign-out failure re-render is scoped to the POST named-logout request', async () => {
  const signOutUrl = new URL(SIGN_OUT_FORM_ACTION, 'http://localhost');
  expect(isFailedSignOutRerender(new Request(signOutUrl, { method: 'POST' }))).toBe(true);
  // A GET navigation, a different named action and a bare form action are not
  // the sign-out failure re-render.
  expect(isFailedSignOutRerender(new Request(signOutUrl))).toBe(false);
  expect(
    isFailedSignOutRerender(new Request('http://localhost/notes?/create', { method: 'POST' })),
  ).toBe(false);
  expect(isFailedSignOutRerender(new Request('http://localhost/notes', { method: 'POST' }))).toBe(
    false,
  );
  // The loader only short-circuits the sign-out re-render; a failed create POST
  // re-render still follows normal authentication.
  const redirect = await assertRejectsIncludes(() =>
    createNotesLoader(stubClient({ user: null }))({
      ...ctx(),
      request: new Request('http://localhost/notes?/create', { method: 'POST' }),
    }),
  );
  expect(isOpenElementRedirect(redirect) && redirect.location).toBe('/login');
});

test('the compiled sign-out form target is exactly the request the loader recognises', async () => {
  const html = await renderNotesPage({ denied: false, notes: [] });
  const match = /<form method="post" action="([^"]*\/logout)"/.exec(html);
  if (match === null) throw new Error('the compiled notes page renders no sign-out form');
  const formAction = match[1] ?? '';
  expect(formAction).toBe(SIGN_OUT_FORM_ACTION);
  const request = new Request(new URL(formAction, 'http://localhost'), { method: 'POST' });
  expect(isFailedSignOutRerender(request)).toBe(true);
  const data = await createNotesLoader(() => {
    throw new Error('the failed sign-out re-render must not call Auth');
  })({ ...ctx(), request });
  expect(data).toEqual({ denied: true });
});

test('successful sign-out forwards Auth cookie removals and redirects to sign-in', async () => {
  const logout = createLogoutAction((_env, _request, headers) => {
    headers.append('set-cookie', 'auth.0=; Max-Age=0');
    headers.append('set-cookie', 'auth.1=; Max-Age=0');
    return { auth: { signOut: () => Promise.resolve({ error: null }) } };
  });
  const context = ctx();
  context.responseHeaders.set('x-request-id', 'id');
  context.responseHeaders.append('set-cookie', 'other=keep');
  const redirect = await assertRejectsIncludes(() => logout(context));
  expect(isOpenElementRedirect(redirect) && redirect.location).toBe('/login');
  expect(context.responseHeaders.getSetCookie()).toEqual([
    'other=keep',
    'auth.0=; Max-Age=0',
    'auth.1=; Max-Age=0',
  ]);
  expect(context.responseHeaders.get('x-request-id')).toBe('id');
});
