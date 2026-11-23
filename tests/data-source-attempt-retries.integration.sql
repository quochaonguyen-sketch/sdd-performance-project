-- Run inside a transaction that is always rolled back.
do $test$
declare
  worker constant text:='test-retry-attempt-owner';
  host text;
  pickup uuid;
  report uuid;
  legacy uuid;
  current_job jsonb;
  job public.data_source_jobs;
  today date:=(now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  if exists (
    select 1 from public.data_source_jobs where source_id in ('pickup_inventory','pickup_volume')
      and status in ('QUEUED','RUNNING','CANCEL_REQUESTED')
  ) then raise exception 'Wait for the fixture sources to be idle'; end if;
  update public.data_source_settings set auto_enabled=false;
  update public.data_source_jobs set retry_not_before=now()+interval '3 hours' where status='QUEUED';
  select hostname into host from public.data_source_worker_active_host where singleton;
  perform public.pulse_data_source_worker(worker,coalesce(host,'test-host'),'test-retry',1);

  insert into public.data_source_jobs(source_id,report_date,events)
    values('pickup_inventory',today,'[{"message":"request"}]') returning id into pickup;
  current_job:=public.claim_data_source_job(worker);
  if (current_job->>'id')::uuid is distinct from pickup then raise exception 'First claim failed'; end if;
  legacy:=(public.begin_data_source_inventory(pickup,worker)->>'id')::uuid;
  if legacy is null then raise exception 'Inventory reservation failed'; end if;
  if not public.complete_data_source_attempt(pickup,worker,0,'RETRY','timeout') then raise exception 'Retry rejected'; end if;
  select * into job from public.data_source_jobs where id=pickup;
  if job.status<>'QUEUED' or job.retry_count<>1 or job.worker_id is not null
    or job.retry_not_before not between now()+interval '60 seconds' and now()+interval '90 seconds'
    or job.legacy_job_id is distinct from legacy
    or job.events->0->>'message'<>'request' then raise exception 'Retry state incorrect'; end if;
  if public.claim_data_source_job(worker) is not null then raise exception 'Backoff was skipped'; end if;
  update public.data_source_jobs set retry_not_before=now() where id=pickup;
  current_job:=public.claim_data_source_job(worker);
  if (current_job->>'id')::uuid is distinct from pickup or (current_job->>'retry_count')::bigint<>1
    then raise exception 'Next attempt was not claimed'; end if;
  if public.complete_data_source_attempt(pickup,worker,0,'FAILED') then raise exception 'Late result overwrote retry'; end if;
  if (public.begin_data_source_inventory(pickup,worker)->>'id')::uuid is distinct from legacy
    then raise exception 'Retry duplicated the inventory reservation'; end if;
  perform public.begin_data_source_publish(pickup,worker);
  perform public.complete_data_source_attempt(pickup,worker,1,'RETRY','rolled_back');
  perform public.control_data_source('pickup_inventory','stop',today,null);
  if (select status from public.data_source_jobs where id=pickup)<>'CANCELLED'
    or (select status from public.lmhub_fetch_jobs where id=legacy)<>'ERROR'
    then raise exception 'Cancellation lost a waiting reservation'; end if;

  insert into public.data_source_jobs(source_id,report_date) values('pickup_volume',today-1)
    returning id into report;
  current_job:=public.claim_data_source_job(worker);
  if (current_job->>'id')::uuid is distinct from report then raise exception 'Report claim failed'; end if;
  update public.data_source_jobs set lease_until=now()-interval '1 second' where id=report;
  if public.claim_data_source_job(worker) is not null then raise exception 'Expired lease skipped backoff'; end if;
  if not exists(select 1 from public.data_source_jobs where id=report and status='QUEUED' and retry_count=1)
    then raise exception 'Lost worker abandoned a read'; end if;
  update public.data_source_jobs set retry_not_before=now() where id=report;
  perform public.claim_data_source_job(worker);
  perform public.begin_data_source_publish(report,worker);
  perform public.complete_data_source_attempt(report,worker,1,'RETRY','timeout');
  if (select status from public.data_source_jobs where id=report)<>'FAILED'
    then raise exception 'Ambiguous publication was repeated'; end if;

  if has_function_privilege('authenticated','public.complete_data_source_attempt(uuid,text,bigint,text,text)','execute')
    then raise exception 'Private retry control is public'; end if;
end $test$;
