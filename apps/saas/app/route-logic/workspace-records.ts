/**
 * /workspace-records route logic (v0.44): plain module so vitest tests never
 * evaluate the compiled page class.
 */
import { type LoaderContext, type PagePropsContext, redirect } from '@openelement/router';
import {
  encodeWorkspaceCursor,
  parseWorkspaceListInput,
  WORKSPACE_PAGE_SIZE,
} from '../../lib/workspace-pagination.ts';
import { createServerSupabase, type ServerSupabaseFactory } from '../../lib/supabase-server.ts';

export interface WorkspaceRecord {
  id: number;
  title: string;
  status: 'active' | 'archived';
  created_at: string;
}

export interface WorkspaceRecordsData {
  denied: boolean;
  invalid?: boolean;
  records?: WorkspaceRecord[];
  nextCursor?: string;
  nextHref?: string;
  /** Echoed list filters so the page's pagination form preserves them. */
  filters?: { workspaceId: string; status?: string; titlePrefix?: string };
  error?: string;
}

export interface WorkspaceRecordsQuery extends PromiseLike<{
  data: WorkspaceRecord[] | null;
  error: { message: string } | null;
}> {
  match(filters: Record<string, unknown>): WorkspaceRecordsQuery;
  ilike(column: string, pattern: string): WorkspaceRecordsQuery;
  or(expression: string): WorkspaceRecordsQuery;
  order(column: string, options: { ascending: boolean }): WorkspaceRecordsQuery;
  limit(count: number): WorkspaceRecordsQuery;
}

export interface WorkspaceRecordsClient {
  auth: { getUser(): Promise<{ data: { user: { id: string } | null } }> };
  from(table: 'workspace_records'): {
    select(columns: string): WorkspaceRecordsQuery;
  };
}

export function createWorkspaceRecordsLoader(
  createClient: ServerSupabaseFactory<WorkspaceRecordsClient> = createServerSupabase,
) {
  return async function workspaceRecordsLoader(
    ctx: LoaderContext<Record<string, string>>,
  ): Promise<WorkspaceRecordsData> {
    const input = parseWorkspaceListInput(new URL(ctx.request.url));
    if (!input) return { denied: false, invalid: true };
    const supabase = createClient(ctx.env, ctx.request, ctx.responseHeaders);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) throw redirect('/login');

    // The equality filters are applied in ONE `match` call: the fluent `eq`
    // surface's conditional generic signature makes TypeScript's structural
    // comparison against this route's narrowed view exceed its instantiation
    // depth (TS2589), and `match` states the same SQL predicate without that
    // overload (audit S2-05 — no cast needed for this seam).
    let query = supabase
      .from('workspace_records')
      .select('id, title, status, created_at')
      .match({
        workspace_id: input.workspaceId,
        ...(input.status ? { status: input.status } : {}),
      });
    if (input.titlePrefix) query = query.ilike('title', `${input.titlePrefix}%`);
    if (input.cursor) {
      query = query.or(
        `created_at.lt.${input.cursor.createdAt},and(created_at.eq.${input.cursor.createdAt},id.lt.${input.cursor.id})`,
      );
    }
    const { data, error } = await query
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(WORKSPACE_PAGE_SIZE + 1);
    if (error) return { denied: false, error: error.message };
    const rows = data ?? [];
    const records = rows.slice(0, WORKSPACE_PAGE_SIZE);
    const last = records.at(-1);
    const nextCursor =
      rows.length > WORKSPACE_PAGE_SIZE && last
        ? encodeWorkspaceCursor({ createdAt: last.created_at, id: last.id })
        : undefined;
    const nextUrl = new URL(ctx.request.url);
    if (nextCursor) nextUrl.searchParams.set('cursor', nextCursor);
    return {
      denied: false,
      records,
      nextCursor,
      nextHref: nextCursor ? `${nextUrl.pathname}${nextUrl.search}` : undefined,
      filters: {
        workspaceId: input.workspaceId,
        status: input.status,
        titlePrefix: input.titlePrefix,
      },
    };
  };
}

/**
 * The /workspace-records page props schema (audit S2-06): the ONE declaration;
 * the projector is typed by it and the route module's page component takes its
 * props parameter from it.
 */
export type WorkspaceRecordsPageProps = {
  invalid: number;
  errorText: string;
  nextCursor: string;
  noNextPage: boolean;
  filterWorkspaceId: string;
  filterStatus: string;
  filterTitlePrefix: string;
  recordRows: Array<{ id: string; line: string }>;
};

/** Request scope → compiled page properties (app/components/page-workspace-records.tsx). */
export function workspaceRecordsPageProps(
  context: PagePropsContext<WorkspaceRecordsData>,
): WorkspaceRecordsPageProps {
  const data = context.data;
  return {
    invalid: data?.invalid ? 1 : 0,
    errorText: data?.error ?? '',
    recordRows: (data?.records ?? []).map((record) => ({
      id: String(record.id),
      line: record.title,
    })),
    nextCursor: data?.nextCursor ?? '',
    noNextPage: !data?.nextCursor,
    filterWorkspaceId: data?.filters?.workspaceId ?? '',
    filterStatus: data?.filters?.status ?? '',
    filterTitlePrefix: data?.filters?.titlePrefix ?? '',
  };
}
