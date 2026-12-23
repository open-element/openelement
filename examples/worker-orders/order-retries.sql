-- Apply once to the local base schema or the previous single-argument example.
-- Existing orders and inserts from the previous Worker get independent keys.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';
alter table public.notebook_orders
  add column submission_id uuid not null default gen_random_uuid(),
  add unique (owner_id, submission_id);

-- The order and its one notebook line must succeed together.
create function public.place_notebook_order(amount integer, submission uuid) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare new_id uuid;
begin
  insert into public.notebook_orders(submission_id) values(submission)
    on conflict (owner_id, submission_id) do nothing returning id into new_id;
  if found then
    insert into public.notebook_items(order_id, quantity) values(new_id, amount);
  else
    -- Read the winner in a new statement after the unique check has waited.
    select o.id into new_id
      from public.notebook_orders o join public.notebook_items i on i.order_id = o.id
      where o.owner_id = auth.uid() and o.submission_id = submission and i.quantity = amount;
    if not found then
      raise sqlstate 'PT409' using message = 'Order submission conflict';
    end if;
  end if;
  return new_id;
end;
$$;
revoke execute on function public.place_notebook_order(integer, uuid) from public, anon;
grant execute on function public.place_notebook_order(integer, uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
