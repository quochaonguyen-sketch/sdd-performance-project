-- A missing row preserves the shared queue's normal multi-host behavior.
create table if not exists public.data_source_worker_active_host (
  singleton boolean primary key default true check (singleton),
  hostname text not null check (length(hostname) between 1 and 100)
);

alter table public.data_source_worker_active_host enable row level security;
revoke all on public.data_source_worker_active_host from public, anon, authenticated;
grant select on public.data_source_worker_active_host to service_role;

create or replace function public.pulse_data_source_worker(p_worker text, p_hostname text, p_version text, p_concurrency integer)
returns boolean language plpgsql security invoker set search_path=pg_catalog as $$
begin
  if exists (select 1 from public.data_source_worker_active_host where hostname is distinct from p_hostname) then
    raise insufficient_privilege using message='Worker host is paused';
  end if;
  insert into public.data_source_workers(id,hostname,version,concurrency,last_seen_at)
    values(p_worker,left(p_hostname,100),left(p_version,100),p_concurrency,now())
  on conflict(id) do update set last_seen_at=now(),version=excluded.version,concurrency=excluded.concurrency;
  return true;
end $$;

-- Keep the deployed claim logic and its source/version gates.
do $migration$
declare
  fn text := pg_get_functiondef('public.claim_data_source_job(text)'::regprocedure);
  marker constant text := 'perform pg_advisory_xact_lock(948251,1);';
begin
  if position('data_source_worker_active_host' in fn)>0 then return; end if;
  if position(marker in fn)=0 then raise exception 'Unexpected data-source claim definition'; end if;
  execute replace(fn, marker, marker || $guard$
  if exists (
    select 1 from public.data_source_worker_active_host active
    where not exists (
      select 1 from public.data_source_workers w where w.id=p_worker and w.hostname=active.hostname
    )
  ) then return null; end if;
$guard$);
end $migration$;

-- The separate overnight poll predates worker IDs. With a host selected,
-- only that worker's RPC requests may take a new lease. Existing leases can finish.
do $migration$
declare
  fn text := pg_get_functiondef('public.claim_overnight_status_sync()'::regprocedure);
  marker constant text := 'select * into s from public.overnight_hold_snapshots h';
begin
  if position('data_source_worker_active_host' in fn)>0 then return; end if;
  if position(marker in fn)=0 then raise exception 'Unexpected overnight claim definition'; end if;
  execute replace(fn, marker, $guard$
  if nullif(current_setting('request.headers',true),'') is not null and exists (
    select 1 from public.data_source_worker_active_host active
    where active.hostname is distinct from
      (current_setting('request.headers',true)::jsonb->>'x-sdd-worker-hostname')
  ) then return null; end if;
  $guard$ || marker);
end $migration$;
