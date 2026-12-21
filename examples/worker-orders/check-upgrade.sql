-- Disposable database only. Reproduce the previous Worker RPC.
create function public.place_notebook_order(amount integer) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare new_id uuid;
begin
  insert into public.notebook_orders default values returning id into new_id;
  insert into public.notebook_items(order_id, quantity) values(new_id, amount);
  return new_id;
end;
$$;
revoke execute on function public.place_notebook_order(integer) from public, anon;
grant execute on function public.place_notebook_order(integer) to authenticated;

-- Seed an existing order and attachment through the previous API.
insert into auth.users values ('00000000-0000-4000-8000-000000000004');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-4000-8000-000000000004';
select public.place_notebook_order(2);
select public.place_notebook_order(3) as old_id \gset
insert into storage.objects values ('notebook-notes', auth.uid()::text || '/' || :'old_id' || '/note.txt');
reset role;

\i order-retries.sql
\i check-policies.sql

-- Switch the Worker back and forward without deleting any retry keys.
set role authenticated;
do $$
declare
  submission uuid := gen_random_uuid();
  old_id uuid;
  new_id uuid;
  rollback_id uuid;
begin
  select order_id into strict old_id from public.notebook_items where quantity = 3;
  new_id := public.place_notebook_order(2, submission);
  rollback_id := public.place_notebook_order(1);
  if public.place_notebook_order(2, submission) is distinct from new_id
     or (select count(distinct submission_id) from public.notebook_orders) <> 4
     or (select quantity from public.notebook_items where order_id = old_id) is distinct from 3
     or (select quantity from public.notebook_items where order_id = rollback_id) is distinct from 1
     or not exists(select from storage.objects where name = auth.uid()::text || '/' || old_id::text || '/note.txt')
  then raise exception 'Upgrade or Worker rollback lost the order, note or retry';
  end if;
end;
$$;
