do $test$
begin
  if has_function_privilege('anon','public.publish_central_pickup_compact(uuid,text,text,timestamptz,jsonb,jsonb,text[],boolean)','execute')
    or has_function_privilege('authenticated','public.publish_central_pickup_compact(uuid,text,text,timestamptz,jsonb,jsonb,text[],boolean)','execute') then
    raise exception 'Compact publisher exposed'; end if;
  begin
    perform public.publish_central_pickup_compact(gen_random_uuid(),'wrong','qa',now(),'[]','[]',array['KV1'],true);
    raise exception 'Ownership bypassed';
  exception when raise_exception then if sqlerrm<>'Invalid pickup ownership' then raise; end if; end;
end $test$;

-- Test decoding without changing live inventory; caller rolls back the stub too.
create temporary table pickup_compact_decoded (payload jsonb);
create or replace function public.publish_central_pickup(p_job uuid,p_worker text,p_snapshot text,p_at timestamptz,p_rows jsonb,p_areas text[],p_complete boolean)
returns integer language plpgsql security invoker set search_path=pg_catalog as $$
begin
  insert into pg_temp.pickup_compact_decoded values(jsonb_build_object('rows',p_rows,'job',p_job,'worker',p_worker,
    'snapshot',p_snapshot,'at',p_at,'areas',p_areas,'complete',p_complete));
  return jsonb_array_length(p_rows);
end $$;
do $test$
declare j uuid:=gen_random_uuid(); groups jsonb; decoded jsonb; n integer;
begin
  groups:='[["4232","Hub","p1","Point","District","District","Address","COT 1","route","rider","KV1","Ward"]]';
  n:=public.publish_central_pickup_compact(j,'qa-worker','qa-snapshot',now(),
    '[["t1","s1","l1","today",0],["t2","s2","l2","yesterday",0]]',groups,array['KV1'],true);
  select payload into decoded from pg_temp.pickup_compact_decoded;
  if n<>2 or decoded->>'job'<>j::text or decoded->>'worker'<>'qa-worker' or decoded->>'snapshot'<>'qa-snapshot'
    or decoded->'areas'<>'["KV1"]' or decoded->'complete'<>'true' or decoded->>'at'<>to_jsonb(now())#>>'{}' then
    raise exception 'Compact metadata lost'; end if;
  if decoded#>'{rows,0}' <> '{"tracking_id":"t1","shipment_id":"s1","sls_tracking_number":"l1","create_time":"today","pickup_station_id":"4232","pickup_station_name":"Hub","pickup_point_id":"p1","pickup_point_name":"Point","pickup_point_district":"District","district":"District","full_address":"Address","cot_group":"COT 1","zone_name":"route","assigned_riders_today":"rider","area":"KV1","ward":"Ward","status":"Assigned"}'::jsonb
    or decoded#>>'{rows,1,tracking_id}'<>'t2' then raise exception 'Compact row differs'; end if;
  begin
    perform public.publish_central_pickup_compact(j,'qa','qa',now(),'[["t","s","l","now",1]]',groups,array['KV1'],true);
    raise exception 'Invalid group reference accepted';
  exception when raise_exception then if sqlerrm<>'Invalid pickup group reference' then raise; end if; end;
  begin
    perform public.publish_central_pickup_compact(j,'qa','qa',now(),'[["t","s","l","now",-1]]',groups,array['KV1'],true);
    raise exception 'Negative group reference accepted';
  exception when raise_exception then if sqlerrm<>'Invalid compact pickup record' then raise; end if; end;
  n:=public.publish_central_pickup_compact(j,'qa','qa',now(),'[]','[]',array['KV1'],true);
  if n<>0 then raise exception 'Empty snapshot changed'; end if;
end $test$;
