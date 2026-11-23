-- Caller rolls the entire transaction back, including these fixtures.
do $test$
declare
  j uuid:=gen_random_uuid(); today date:=(now() at time zone 'Asia/Ho_Chi_Minh')::date;
  token text:=md5(gen_random_uuid()::text); events jsonb; result jsonb; baseline integer;
begin
  if exists(select 1 from public.data_source_jobs where source_id='onhold_daily'
    and status in ('QUEUED','RUNNING','CANCEL_REQUESTED')) then
    raise exception 'Wait for real OH source job before test';
  end if;
  insert into public.data_source_jobs(id,source_id,report_date,status,phase,worker_id,lease_until)
    values(j,'onhold_daily',today,'RUNNING','publishing','qa-oh-clock',now()+interval '5 minutes');
  events:=jsonb_build_array(jsonb_build_object('order_key',token||token,'order_code','CLOCK-'||token,
    'area','Khu vực 1','reason','169','hour',10,'status',5,'district','QA district','ward','QA ward',
    'rider_code','QA-CLOCK','rider_name','QA Clock','reason_label','Recipient unavailable for parcel'));
  -- Force initialization of metadata even when today's report already exists.
  update public.onhold_daily_reports set collection_started_at=null where report_date=today;
  result:=public.record_central_onhold(j,'qa-oh-clock',events,1,0,now()+interval '4 seconds');
  if (result->>'new_orders')::int<>1 then raise exception 'Small clock skew rejected'; end if;
  baseline:=(result->>'total_orders')::int;
  if (select collection_started_at from public.onhold_daily_reports where report_date=today) is distinct from now()
    then raise exception 'Future scan start was not clamped to database time'; end if;
  result:=public.record_central_onhold(j,'qa-oh-clock',events,1,0,now()+interval '30 seconds');
  if (result->>'new_orders')::int<>0 or (result->>'total_orders')::int<>baseline
    then raise exception 'Clock skew retry duplicated orders'; end if;
  if not exists(select 1 from public.onhold_daily_orders where report_date=today and order_key=token||token)
    then raise exception 'Order details were lost'; end if;
  begin
    perform public.record_central_onhold(j,'qa-oh-clock',events,1,0,now()+interval '31 seconds');
    raise exception 'Excessive clock skew accepted';
  exception when raise_exception then if sqlerrm<>'Incomplete OH scan' then raise; end if; end;
  begin
    perform public.record_central_onhold(j,'qa-oh-clock',events,1,0,now()-interval '1 day');
    raise exception 'Previous-day scan accepted';
  exception when raise_exception then if sqlerrm<>'Incomplete OH scan' then raise; end if; end;
  begin
    perform public.record_central_onhold(j,'wrong-worker',events,1,0,now()+interval '4 seconds');
    raise exception 'Wrong worker accepted';
  exception when raise_exception then if sqlerrm<>'Invalid OH ownership or closed report date' then raise; end if; end;
  begin
    perform public.record_central_onhold(j,'qa-oh-clock',events,2,0,now()+interval '4 seconds');
    raise exception 'Incomplete scan accepted';
  exception when raise_exception then if sqlerrm<>'Incomplete OH scan' then raise; end if; end;
  update public.data_source_jobs set status='SUCCEEDED',phase='finished' where id=j;
end $test$;
