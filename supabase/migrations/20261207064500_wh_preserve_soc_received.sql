-- Preserve a verified SOC receipt when an older producer omits the optional field.
do $migration$
declare body text; anchor text:=' insert into public.wh_tracking_snapshots(station_id,report_date,snapshot_at,job_id,orders)';
begin
 body:=pg_get_functiondef('public.publish_wh_tracking(uuid,text,text,jsonb,timestamptz)'::regprocedure);
 if position('preserve_verified_soc_receipt' in body)>0 then return; end if;
 if position('soc_received_at' in body)=0 or position(anchor in body)=0 then raise exception 'Unexpected WH publisher definition'; end if;
 body:=replace(body,anchor,$patch$
 -- preserve_verified_soc_receipt: retain only the same shipment's validated milestone.
 p_rows:=(select coalesce(jsonb_agg(case
  when nullif(e->>'soc_received_at','') is null and prior.r->>'soc_received_at' is not null
  then e||jsonb_build_object('soc_received_at',prior.r->>'soc_received_at') else e end),'[]'::jsonb)
  from jsonb_array_elements(p_rows) e
  left join lateral (
   select old from public.wh_tracking_snapshots s cross join lateral jsonb_array_elements(s.orders) old
   where s.station_id=p_station and s.report_date=day and old->>'shipment_id'=e->>'shipment_id' limit 1
  ) prior(r) on true);
 insert into public.wh_tracking_snapshots(station_id,report_date,snapshot_at,job_id,orders)
 $patch$);
 execute body;
end $migration$;
notify pgrst,'reload schema';
