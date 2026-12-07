-- Use the authoritative rider directory only for orders with an unresolved area.
do $migration$
declare body text; anchor text:=' insert into public.wh_tracking_snapshots(station_id,report_date,snapshot_at,job_id,orders)';
begin
 body:=pg_get_functiondef('public.publish_wh_tracking(uuid,text,text,jsonb,timestamptz)'::regprocedure);
 if position('wh_rider_area_fallback' in body)>0 then return; end if;
 if position(anchor in body)=0 then raise exception 'Unexpected WH publisher definition'; end if;
 body:=replace(body,anchor,$patch$
 -- wh_rider_area_fallback: do not infer identity from rider names or alter known geography.
 p_rows:=(select coalesce(jsonb_agg(case
  when coalesce(e->>'area','') not in ('KV1','KV2','KV3','KV4','KV5') and region.kv is not null
  then e||jsonb_build_object('area',region.kv) else e end),'[]'::jsonb)
  from jsonb_array_elements(p_rows) e
  left join lateral (
   select min(r.kv) as kv from public.riders r
   where btrim(r.rider_code)~'^[0-9]+$' and btrim(e->>'driver_id')~'^[0-9]+$'
    and ltrim(btrim(r.rider_code),'0')<>''
    and ltrim(btrim(r.rider_code),'0')=ltrim(btrim(e->>'driver_id'),'0')
   having count(*)=count(r.kv) and count(distinct r.kv)=1
    and bool_and(r.kv in ('KV1','KV2','KV3','KV4','KV5'))
  ) region on true);
 insert into public.wh_tracking_snapshots(station_id,report_date,snapshot_at,job_id,orders)
 $patch$);
 execute body;
end $migration$;
notify pgrst,'reload schema';
