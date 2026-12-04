-- Keep verified out-of-scope observations out of cumulative scans from older workers.
create table if not exists public.onhold_daily_exclusions (
  report_date date not null references public.onhold_daily_reports(report_date) on delete cascade,
  order_key text not null check(order_key ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  primary key(report_date,order_key)
);
alter table public.onhold_daily_exclusions enable row level security;
revoke all on public.onhold_daily_exclusions from public,anon,authenticated;
grant select,insert,delete on public.onhold_daily_exclusions to service_role;

do $migration$
declare
  fn text:=pg_get_functiondef('public.record_central_onhold(uuid,text,jsonb,integer,integer,timestamptz)'::regprocedure);
  anchor text:='p_started:=least(p_started,now());';
begin
  if position('public.onhold_daily_exclusions' in fn)>0 then return; end if;
  if position(anchor in fn)=0 then raise exception 'Unexpected OH publisher definition'; end if;
  fn:=replace(fn,anchor,$filter$
  -- Validate the full scan first, then omit previously verified out-of-scope keys.
  p_excluded:=p_excluded+(select count(*)::integer from jsonb_array_elements(p_events) e
    where exists(select 1 from public.onhold_daily_exclusions x
      where x.report_date=current_day and x.order_key=e->>'order_key'));
  p_events:=(select coalesce(jsonb_agg(e),'[]'::jsonb) from jsonb_array_elements(p_events) e
    where not exists(select 1 from public.onhold_daily_exclusions x
      where x.report_date=current_day and x.order_key=e->>'order_key'));
  p_started:=least(p_started,now());
  $filter$);
  execute fn;
end $migration$;
notify pgrst,'reload schema';
