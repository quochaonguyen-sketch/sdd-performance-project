-- Optional true SOC-receipt timestamp. Keep all installed publisher safeguards.
do $migration$
declare body text; patched text;
begin
 body:=pg_get_functiondef('public.publish_wh_tracking(uuid,text,text,jsonb,timestamptz)'::regprocedure);
 if position('soc_received_at' in body)>0 then return; end if;
 patched:=replace(body,'''onhold_at'',''soc_pending_at''','''onhold_at'',''soc_pending_at'',''soc_received_at''');
 if patched=body then raise exception 'Unexpected WH publisher field list'; end if;
 execute patched;
end $migration$;
notify pgrst,'reload schema';
