#!/bin/sh
# PostgreSQL 17 local regression. Use a new cluster and no TCP listener.
set -eu
cd "$(dirname "$0")"
scratch=$(mktemp -d)
cleanup() {
  if [ -f "$scratch/db/postmaster.pid" ]; then
    pg_ctl -D "$scratch/db" -m fast -w stop || return 1
  fi
  rm -rf "$scratch"
}
trap cleanup EXIT
initdb --no-locale -E UTF8 --auth-local=trust --auth-host=reject -D "$scratch/db" >/dev/null
pg_ctl -D "$scratch/db" -l "$scratch/log" -o "-p 5432 -h '' -k '$scratch'" -w start
psql -X -v ON_ERROR_STOP=1 -h "$scratch" -p 5432 -U "$(id -un)" postgres <<'SQL'
-- Stand-ins for Supabase-managed relations and identity in this disposable cluster.
create role anon;
create role authenticated;
create schema auth;
create schema storage;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select current_setting('request.jwt.claim.sub',true)::uuid $$;
create table storage.buckets (id text primary key,name text,public boolean,file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (bucket_id text references storage.buckets(id),name text,primary key(bucket_id,name));
alter table storage.objects enable row level security;
grant usage on schema auth,storage to authenticated,anon;
grant all on storage.objects to authenticated,anon;
\i schema.sql
create database upgrade_test template postgres;
\i order-retries.sql
\i check-policies.sql
\connect upgrade_test
\i check-upgrade.sql
SQL

# Two database sessions submit one form. Both must receive the same order ID.
sql() {
  psql -XAtq -v ON_ERROR_STOP=1 -h "$scratch" -p 5432 -U "$(id -un)" postgres "$@"
}
owner=00000000-0000-4000-8000-000000000001
submission=00000000-0000-4000-8000-000000000003
sql -c "insert into auth.users values ('$owner')"
place() {
  sql -c "set role authenticated; set request.jwt.claim.sub='$owner';
    select public.place_notebook_order(2, '$submission');"
}
place >"$scratch/first" &
writer=$!
place >"$scratch/second"
wait "$writer"
cmp "$scratch/first" "$scratch/second"
test "$(sql -c 'select count(*) from notebook_orders')" = 1
test "$(sql -c 'select sum(quantity) from notebook_items')" = 2
echo "Concurrent form replay returned one order for two notebooks."
