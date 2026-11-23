-- Lossless transport; the existing publisher retains all validation and atomic writes.
create or replace function public.publish_central_pickup_compact(
  p_job uuid,p_worker text,p_snapshot text,p_at timestamptz,
  p_records jsonb,p_groups jsonb,p_areas text[],p_complete boolean)
returns integer language plpgsql security invoker set search_path=pg_catalog
set statement_timeout='120s' set work_mem='16MB' as $$
declare expanded jsonb;
begin
  if jsonb_typeof(p_records) is distinct from 'array' or jsonb_typeof(p_groups) is distinct from 'array' then
    raise exception 'Invalid compact pickup arrays'; end if;
  if exists(select 1 from jsonb_array_elements(p_groups) g where
    case when jsonb_typeof(g)<>'array' then true else jsonb_array_length(g)<>12 end) then
    raise exception 'Invalid compact pickup group'; end if;
  if exists(select 1 from jsonb_array_elements(p_records) r where
    case when jsonb_typeof(r)<>'array' then true when jsonb_array_length(r)<>5 then true else
      jsonb_typeof(r->4) is distinct from 'number' or (r->>4)!~'^[0-9]+$' end) then
    raise exception 'Invalid compact pickup record'; end if;
  if exists(select 1 from jsonb_array_elements(p_records) r where
    (r->>4)::numeric>=jsonb_array_length(p_groups)) then raise exception 'Invalid pickup group reference'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'tracking_id',r->0,'shipment_id',r->1,'sls_tracking_number',r->2,'create_time',r->3,
    'pickup_station_id',g->0,'pickup_station_name',g->1,'pickup_point_id',g->2,
    'pickup_point_name',g->3,'pickup_point_district',g->4,'district',g->5,'full_address',g->6,
    'cot_group',g->7,'zone_name',g->8,'assigned_riders_today',g->9,'area',g->10,'ward',g->11,
    'status','Assigned')),'[]'::jsonb) into expanded
    from jsonb_array_elements(p_records) r
    cross join lateral (select p_groups->((r->>4)::int) as g) dimensions;
  return public.publish_central_pickup(p_job,p_worker,p_snapshot,p_at,expanded,p_areas,p_complete);
end $$;
revoke all on function public.publish_central_pickup_compact(uuid,text,text,timestamptz,jsonb,jsonb,text[],boolean) from public,anon,authenticated;
grant execute on function public.publish_central_pickup_compact(uuid,text,text,timestamptz,jsonb,jsonb,text[],boolean) to service_role;
notify pgrst,'reload schema';
