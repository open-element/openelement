-- In a disposable test database only. No changes survive this transaction.
begin;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000002');

set local role authenticated;
do $$
declare
  alice constant uuid := '00000000-0000-4000-8000-000000000001';
  bob constant uuid := '00000000-0000-4000-8000-000000000002';
  submission constant uuid := gen_random_uuid();
  a uuid;
  b uuid;
  empty_order uuid;
  note text;
begin
  perform set_config('request.jwt.claim.sub', alice::text, true);
  a := public.place_notebook_order(2, submission);
  if public.place_notebook_order(2, submission) is distinct from a then
    raise exception 'retry did not return original order';
  end if;
  begin
    perform public.place_notebook_order(4, submission);
    raise exception 'changed quantity accepted on retry';
  exception when sqlstate 'PT409' then null;
  end;
  insert into public.notebook_orders default values returning id into empty_order;
  note := alice::text || '/' || a::text || '/note.txt';
  insert into storage.objects(bucket_id, name) values ('notebook-notes', note);
  if not exists(select from storage.objects where name=note) then raise exception 'own upload invisible'; end if;
  begin
    perform public.place_notebook_order(6, gen_random_uuid());
    raise exception 'invalid quantity accepted';
  exception when check_violation then null;
  end;
  if (select count(*) from public.notebook_orders) <> 2 then raise exception 'partial insert'; end if;
  perform set_config('request.jwt.claim.sub', bob::text, true);
  b := public.place_notebook_order(3, submission);
  if b = a then raise exception 'shared submission across owners'; end if;
  if exists(select from public.notebook_orders where id=a)
     or exists(select from public.notebook_items where order_id=a)
     or exists(select from storage.objects where name=note) then
    raise exception 'cross-user read';
  end if;
  delete from public.notebook_orders where id=a;
  if found then raise exception 'foreign delete'; end if;
  update public.notebook_items set quantity=4 where order_id=a;
  if found then raise exception 'foreign edit'; end if;
  delete from storage.objects where name=note;
  if found then raise exception 'foreign note deletion'; end if;
  begin
    insert into public.notebook_orders(owner_id) values(alice);
    raise exception 'forged owner';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.notebook_orders set owner_id=alice where id=b;
    raise exception 'ownership change';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.notebook_items values(empty_order,2);
    raise exception 'foreign parent';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.notebook_items set order_id=empty_order where order_id=b;
    raise exception 'moved to foreign parent';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects(bucket_id,name) values('notebook-notes',bob::text||'/'||a::text||'/note.txt');
    raise exception 'foreign attachment';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub', alice::text, true);
  update storage.objects set name=note where name=note;
  if found then raise exception 'immutable note overwritten'; end if;
  delete from storage.objects where name=note;
  if not found then raise exception 'own delete rejected'; end if;
  delete from public.notebook_orders where id=a;
  if not found then raise exception 'own parent deletion rejected'; end if;
end;
$$;
set local role anon;
do $$
begin
  begin
    perform public.place_notebook_order(2, gen_random_uuid());
    raise exception 'anonymous order accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;
rollback;
