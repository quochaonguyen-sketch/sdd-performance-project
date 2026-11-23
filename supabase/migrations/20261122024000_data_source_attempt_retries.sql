alter table public.data_source_jobs
  add column if not exists retry_count bigint not null default 0,
  add column if not exists retry_not_before timestamptz;

create or replace function public.complete_data_source_attempt(
  p_job uuid, p_worker text, p_attempt bigint, p_outcome text, p_reason text default null
) returns boolean language plpgsql security invoker set search_path=pg_catalog as $$
declare
  j public.data_source_jobs;
  wait_seconds integer;
  next_try timestamptz;
  msg text;
begin
  if p_outcome is null or p_outcome not in ('SUCCEEDED','FAILED','CANCELLED','RETRY') then
    raise exception 'Invalid attempt outcome';
  end if;
  select * into j from public.data_source_jobs
    where id=p_job and worker_id=p_worker and retry_count=p_attempt
      and status in ('RUNNING','CANCEL_REQUESTED') for update;
  if not found then return false; end if;

  -- A lost response after an inventory commit must not run that publication again.
  if j.legacy_job_id is not null and exists (
    select 1 from public.lmhub_fetch_jobs where id=j.legacy_job_id and status='DONE'
  ) then
    return public.finish_data_source_job(p_job,p_worker,'SUCCEEDED');
  end if;
  if p_outcome<>'RETRY' then
    return public.finish_data_source_job(p_job,p_worker,p_outcome);
  end if;
  if j.status='CANCEL_REQUESTED' then
    return public.finish_data_source_job(p_job,p_worker,'CANCELLED');
  end if;
  if not coalesce(
    (j.phase='fetching' and p_reason in ('network','timeout','upstream','busy','lease'))
    or (j.phase='publishing' and p_reason='rolled_back'
      and j.source_id in ('pickup_inventory','return_inventory','linehaul','delivery_realtime','wh_tracking')),
    false
  ) then
    return public.finish_data_source_job(p_job,p_worker,'FAILED');
  end if;
  if j.source_id not in ('pickup_volume','delivery_volume','performance')
    and j.report_date<>(now() at time zone 'Asia/Ho_Chi_Minh')::date then
    return public.finish_data_source_job(p_job,p_worker,'FAILED');
  end if;

  wait_seconds:=least(900,60*(1 << least(j.retry_count,4)::integer)+floor(random()*30)::integer);
  next_try:=now()+make_interval(secs=>wait_seconds);
  msg:='Lỗi tạm thời; thử lại lần '||(j.retry_count+1)||' sau '||wait_seconds||' giây';
  update public.data_source_jobs set
    status='QUEUED',phase='queued',worker_id=null,lease_until=null,started_at=null,finished_at=null,
    retry_count=j.retry_count+1,retry_not_before=next_try,message=msg,
    events=coalesce((
      select jsonb_agg(value order by ord)
      from jsonb_array_elements(j.events) with ordinality as e(value,ord)
      where ord=1 or ord>jsonb_array_length(j.events)-39
    ),'[]'::jsonb)||jsonb_build_array(jsonb_build_object('at',now(),'message',msg,'retry_at',next_try,'reason',p_reason))
  where id=p_job;
  update public.lmhub_fetch_jobs set message=msg,updated_at=now()
    where id=j.legacy_job_id and status='RUNNING';
  return true;
end $$;

revoke all on function public.complete_data_source_attempt(uuid,text,bigint,text,text) from public,anon,authenticated;
grant execute on function public.complete_data_source_attempt(uuid,text,bigint,text,text) to service_role;

-- A queued retry can be stopped by the user or by the existing schedule window.
create or replace function public.release_cancelled_inventory_retry()
returns trigger language plpgsql security invoker set search_path=pg_catalog as $$
begin
  update public.lmhub_fetch_jobs set status='ERROR',error_message=new.message,finished_at=now(),updated_at=now()
    where id=old.legacy_job_id and status='RUNNING';
  return new;
end $$;

drop trigger if exists release_cancelled_inventory_retry on public.data_source_jobs;
create trigger release_cancelled_inventory_retry after update of status on public.data_source_jobs
  for each row when (old.status='QUEUED' and new.status='CANCELLED' and old.legacy_job_id is not null)
  execute function public.release_cancelled_inventory_retry();

-- Reuse the same legacy reservation while retrying exactly the same inventory job.
do $migration$
declare
  fn text:=pg_get_functiondef('public.begin_data_source_inventory(uuid,text)'::regprocedure);
  marker constant text:='owner:=''sdd-''||kind||''-central-''||p_job::text;';
begin
  if position('j.retry_count' in fn)>0 then return; end if;
  if position(marker in fn)=0 then raise exception 'Unexpected inventory reservation definition'; end if;
  execute replace(fn,marker,marker||$guard$
  if j.retry_count>0 and j.legacy_job_id is not null then
    update public.lmhub_fetch_jobs set message='Worker đang thử lại',updated_at=now()
      where id=j.legacy_job_id and worker_id=owner and status='RUNNING' returning * into legacy;
    if found then return jsonb_build_object('id',legacy.id,'worker_id',owner); end if;
  end if;
$guard$);
end $migration$;

-- Preserve the current host and capability gates while postponing transient attempts.
do $migration$
declare
  fn text:=pg_get_functiondef('public.claim_data_source_job(text)'::regprocedure);
  claim_marker constant text:='select * into j from public.data_source_jobs where status=''QUEUED'' and (source_id';
  start_at integer;
  end_at integer;
begin
  if position('retry_not_before' in fn)>0 then return; end if;
  start_at:=position('update public.data_source_jobs set status=''FAILED'',phase=''finished''' in fn);
  end_at:=position('perform public.enqueue_due_data_sources();' in fn);
  if start_at=0 or end_at<=start_at or position(claim_marker in fn)=0
    or position('capacity integer;' in fn)=0 then raise exception 'Unexpected central claim definition'; end if;
  fn:=substring(fn from 1 for start_at-1)||$reap$
  for stale in select * from public.data_source_jobs where status in ('RUNNING','CANCEL_REQUESTED')
    and lease_until<now() for update skip locked loop
    perform public.complete_data_source_attempt(stale.id,stale.worker_id,stale.retry_count,
      case when stale.status='CANCEL_REQUESTED' then 'CANCELLED'
           when stale.phase='fetching' then 'RETRY' else 'FAILED' end,'lease');
  end loop;
  update public.data_source_jobs set status='CANCELLED',phase='finished',finished_at=now(),
    message='Ngày dữ liệu đã qua; chờ lịch tiếp theo'
    where status='QUEUED' and retry_count>0
      and source_id not in ('pickup_volume','delivery_volume','performance')
      and report_date<>(now() at time zone 'Asia/Ho_Chi_Minh')::date;
  -- Legacy callers consider reservations stale after three minutes. Refresh
  -- a waiting central reservation at most once per minute.
  update public.lmhub_fetch_jobs legacy set updated_at=now()
    from public.data_source_jobs pending
    where pending.status='QUEUED' and pending.retry_count>0 and pending.legacy_job_id=legacy.id
      and legacy.status='RUNNING' and legacy.updated_at<now()-interval '1 minute';
  $reap$||substring(fn from end_at);
  fn:=replace(fn,'capacity integer;','capacity integer; stale public.data_source_jobs;');
  fn:=replace(fn,claim_marker,
    'select * into j from public.data_source_jobs where status=''QUEUED'' and (retry_not_before is null or retry_not_before<=now()) and (source_id');
  execute fn;
end $migration$;
