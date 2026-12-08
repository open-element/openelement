/**
 * /notes route logic (v0.44) — RLS-protected resource (reference starter,
 * #983). Plain module so vitest tests never evaluate the compiled page class.
 *
 * The loader reads the session from the request cookies (via @supabase/ssr)
 * and queries the notes table with the user's JWT — RLS scopes the rows
 * server-side. Anonymous requests redirect to /login (0.43 rendered a denied
 * branch; the compiled grammar v1 cannot express a static denied variant next
 * to a dynamic authenticated variant, and the redirect is the sanctioned
 * control-flow channel).
 *
 * The page also hosts the sign-out action (named action `logout` on POST
 * /notes), which clears the session cookies through the same channel. A failed
 * sign-out re-runs the loader on the same POST request; the loader derives that
 * retry branch from the request context alone (`isFailedSignOutRerender`), not
 * from module-level request state.
 */
import {
  type ActionContext,
  fail,
  type LoaderContext,
  type OpenElementActionFailure,
  type PagePropsContext,
  redirect,
} from '@openelement/router';
import { createServerSupabase, type ServerSupabaseFactory } from '../../lib/supabase-server.ts';
import {
  MAX_NOTE_BODY_LENGTH,
  MAX_NOTE_TITLE_LENGTH,
  noteCharLength,
} from '../../lib/notes-limits.ts';
import {
  decodeNotesCursor,
  encodeNotesCursor,
  NOTES_PAGE_SIZE,
} from '../../lib/notes-pagination.ts';

export interface NoteRow {
  id: string;
  title: string;
  body: string;
  created_at: string;
}

export interface NotesData {
  denied: boolean;
  email?: string;
  notes?: NoteRow[];
  nextCursor?: string;
  nextHref?: string;
  error?: string;
  /** Public realtime wiring for the notes-live island (anon key is public
   * by design; events are hard-filtered to the owner's user_id). The
   * access token is the user's own short-lived JWT — Realtime scopes
   * postgres_changes by RLS, so the anon role alone would receive nothing. */
  live?: {
    url: string;
    anonKey: string;
    userId: string;
    accessToken: string;
    accessTokenExpiresAt?: number;
  };
}

export interface CreateNoteData {
  error?: string;
  title?: string;
  body?: string;
}

export interface NotesSupabaseClient {
  auth: {
    getUser(): Promise<{
      data: { user: { id: string; email?: string } | null };
    }>;
    getSession(): Promise<{
      data: { session: { access_token: string; expires_at?: number } | null };
    }>;
  };
  from(table: 'notes'): {
    select(columns: string): NotesQuery;
    insert(values: { user_id: string; title: string; body: string }): PromiseLike<{
      error: { message: string } | null;
    }>;
  };
}

export interface NotesQuery extends PromiseLike<{
  data: NoteRow[] | null;
  error: { message: string } | null;
}> {
  or(expression: string): NotesQuery;
  order(column: string, options: { ascending: boolean }): NotesQuery;
  limit(count: number): NotesQuery;
}

// The bounds live in lib/notes-limits.ts (audit S2-08): the SQL constraint,
// this action and the page's maxlength attributes are one invariant. Re-exported
// here because the route logic's public surface (and its tests) already named
// these constants.
export { MAX_NOTE_BODY_LENGTH, MAX_NOTE_TITLE_LENGTH } from '../../lib/notes-limits.ts';

/**
 * The named sign-out action. The route markup renders {@link SIGN_OUT_FORM_ACTION}
 * and the loader derives its failure re-render from that ONE spelling, so the
 * action name cannot drift between the form and the detector.
 */
export const LOGOUT_ACTION_NAME = 'logout';
/** The Router reads a named action from the query key beginning with `/`. */
export const LOGOUT_ACTION_QUERY = `/${LOGOUT_ACTION_NAME}`;
/** The sign-out form target the route markup renders. */
export const SIGN_OUT_FORM_ACTION = `/notes?${LOGOUT_ACTION_QUERY}`;

/**
 * Detect the Router's native-channel failure re-render of the named sign-out
 * action from the request context alone: the framework re-runs the loader with
 * the same POST request that submitted the action. Nothing is staged between
 * the phases — a fresh GET, a POST for another action, the fetch channel and a
 * successful redirect (which never reaches the loader) all fail this test.
 */
export function isFailedSignOutRerender(request: Request): boolean {
  if (request.method !== 'POST') return false;
  for (const key of new URL(request.url).searchParams.keys()) {
    if (key.startsWith('/')) return key === LOGOUT_ACTION_QUERY;
  }
  return false;
}

export function createNotesLoader(
  createClient: ServerSupabaseFactory<NotesSupabaseClient> = createServerSupabase,
) {
  return async function loader(ctx: LoaderContext<Record<string, string>>): Promise<NotesData> {
    // A native sign-out failure re-runs the loader with the same POST request
    // (the framework's failure re-render). Derive that branch from the request
    // alone; render the retry form without another Auth call or any private
    // Notes data.
    if (isFailedSignOutRerender(ctx.request)) return { denied: true };
    const supabase = createClient(ctx.env, ctx.request, ctx.responseHeaders);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) throw redirect('/login');
    const cursor = decodeNotesCursor(new URL(ctx.request.url).searchParams.get('cursor'));
    let query = supabase.from('notes').select('id, title, body, created_at');
    if (cursor) {
      query = query.or(
        `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
      );
    }
    const { data, error } = await query
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(NOTES_PAGE_SIZE + 1);
    if (error) return { denied: false, email: user.email, error: error.message };
    const rows = data ?? [];
    const notes = rows.slice(0, NOTES_PAGE_SIZE);
    const last = notes.at(-1);
    const nextCursor =
      rows.length > NOTES_PAGE_SIZE && last
        ? encodeNotesCursor({ createdAt: last.created_at, id: last.id })
        : undefined;
    const nextUrl = new URL(ctx.request.url);
    if (nextCursor) nextUrl.searchParams.set('cursor', nextCursor);
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return {
      denied: false,
      email: user.email,
      notes,
      nextCursor,
      nextHref: nextCursor ? `${nextUrl.pathname}${nextUrl.search}` : undefined,
      live: {
        url: ctx.env.SUPABASE_URL ?? '',
        anonKey: ctx.env.SUPABASE_ANON_KEY ?? '',
        userId: user.id,
        accessToken: session?.access_token ?? '',
        accessTokenExpiresAt: session?.expires_at,
      },
    };
  };
}

export function createNoteAction(
  createClient: ServerSupabaseFactory<NotesSupabaseClient> = createServerSupabase,
) {
  return async function create(
    ctx: ActionContext<Record<string, string>>,
  ): Promise<OpenElementActionFailure<CreateNoteData>> {
    const title = String(ctx.formData.get('title') ?? '').trim();
    const body = String(ctx.formData.get('body') ?? '').trim();
    if (!title) return fail(422, { error: 'title is required', title, body });
    if (noteCharLength(title) > MAX_NOTE_TITLE_LENGTH) {
      return fail(422, {
        error: `title exceeds ${MAX_NOTE_TITLE_LENGTH} characters`,
        title,
        body,
      });
    }
    if (noteCharLength(body) > MAX_NOTE_BODY_LENGTH) {
      return fail(422, {
        error: `body exceeds ${MAX_NOTE_BODY_LENGTH} characters`,
        title,
        body,
      });
    }
    const supabase = createClient(ctx.env, ctx.request, ctx.responseHeaders);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return fail(401, { error: 'sign-in required to create notes', title, body });
    const { error } = await supabase.from('notes').insert({
      user_id: user.id,
      title,
      body,
    });
    if (error) return fail(422, { error: error.message, title, body });
    throw redirect('/notes');
  };
}

type LogoutContext = Pick<LoaderContext, 'env' | 'request' | 'responseHeaders'>;
export interface LogoutAuthClient {
  auth: { signOut(): PromiseLike<{ error: { message: string } | null }> };
}

export function createLogoutAction(
  createClient: ServerSupabaseFactory<LogoutAuthClient> = createServerSupabase,
) {
  return async function logout(ctx: LogoutContext) {
    const authHeaders = new Headers();
    const { error } = await createClient(ctx.env, ctx.request, authHeaders).auth.signOut();
    if (error) {
      // Auth can emit cookie deletions even when remote revocation fails.
      // Keep the browser's existing cookies so the user can retry. The 409
      // re-render is derived from this same POST request by
      // isFailedSignOutRerender — there is no module-level request ledger.
      return fail(409, { error: 'Could not sign out. Try again.' });
    }
    for (const cookie of authHeaders.getSetCookie()) {
      ctx.responseHeaders.append('set-cookie', cookie);
    }
    throw redirect('/login');
  };
}

export const logoutAction = createLogoutAction();

/**
 * The /notes page props schema (audit S2-06): the ONE declaration. The projector
 * below is typed by it, and the route module's page component takes its props
 * parameter from it — a hand-written copy cannot drift from the projector.
 */
export type NotesPageProps = {
  whoText: string;
  errorText: string;
  actionErrorText: string;
  signOutFormAction: string;
  titleEcho: string;
  titleLimit: number;
  bodyLimit: number;
  bodyEcho: string;
  noteRows: Array<{ id: string; line: string }>;
  nextCursor: string;
  noNextPage: boolean;
  liveUrl: string;
  liveAnonKey: string;
  liveUserId: string;
  liveAccessToken: string;
  liveAccessTokenExpiresAt: string;
};

/** Project the notes, cursor and Realtime handoff into request-time page props. */
export function notesPageProps(context: PagePropsContext<NotesData>): NotesPageProps {
  const data = context.data;
  const actionData = context.actionData as CreateNoteData | undefined;
  const live = data?.live;
  return {
    whoText: data?.email ? `signed-in:${data.email}` : '',
    errorText: data?.error ?? '',
    actionErrorText: actionData?.error ?? '',
    signOutFormAction: SIGN_OUT_FORM_ACTION,
    titleEcho: actionData?.title ?? '',
    bodyEcho: actionData?.body ?? '',
    titleLimit: MAX_NOTE_TITLE_LENGTH,
    bodyLimit: MAX_NOTE_BODY_LENGTH,
    noteRows: (data?.notes ?? []).map((note) => ({
      id: note.id,
      line: `${note.title} — ${note.body}`,
    })),
    nextCursor: data?.nextCursor ?? '',
    noNextPage: !data?.nextCursor,
    liveUrl: live?.url ?? '',
    liveAnonKey: live?.anonKey ?? '',
    liveUserId: live?.userId ?? '',
    liveAccessToken: live?.accessToken ?? '',
    liveAccessTokenExpiresAt: live?.accessTokenExpiresAt ? String(live.accessTokenExpiresAt) : '',
  };
}
