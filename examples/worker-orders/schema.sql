-- Empty local project only. Apply order-retries.sql next.
begin;

create table public.notebook_orders (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index notebook_orders_owner_date on public.notebook_orders (owner_id, created_at desc);

create table public.notebook_items (
  order_id uuid primary key references public.notebook_orders(id) on delete cascade,
  quantity integer not null check (quantity between 1 and 5)
);

alter table public.notebook_orders enable row level security;
alter table public.notebook_items enable row level security;
revoke all on public.notebook_orders, public.notebook_items from anon, authenticated, public;
grant select, insert, delete on public.notebook_orders to authenticated;
grant select, insert, update, delete on public.notebook_items to authenticated;

create policy "Own notebook orders" on public.notebook_orders for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- A line is visible or writable only through a parent visible to the same caller.
create policy "Own notebook items" on public.notebook_items for all to authenticated
  using (exists (select 1 from public.notebook_orders o where o.id = order_id))
  with check (exists (select 1 from public.notebook_orders o where o.id = order_id));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('notebook-notes', 'notebook-notes', false, 65536, array['text/plain']);

-- Immutable attachments. Replacing a note requires an explicit delete.
create policy "Read own notebook notes" on storage.objects for select to authenticated
  using (bucket_id = 'notebook-notes' and exists (
    select 1 from public.notebook_orders o
    where storage.objects.name = o.owner_id::text || '/' || o.id::text || '/note.txt'
  ));
create policy "Add own notebook notes" on storage.objects for insert to authenticated
  with check (bucket_id = 'notebook-notes' and exists (
    select 1 from public.notebook_orders o
    where storage.objects.name = o.owner_id::text || '/' || o.id::text || '/note.txt'
  ));
create policy "Delete own notebook notes" on storage.objects for delete to authenticated
  using (bucket_id = 'notebook-notes' and exists (
    select 1 from public.notebook_orders o
    where storage.objects.name = o.owner_id::text || '/' || o.id::text || '/note.txt'
  ));
commit;
