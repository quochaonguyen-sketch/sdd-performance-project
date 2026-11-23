-- Preserve the installed publication (including order details and retention).
-- Only tolerate small worker clock drift; never store a future collection start.
do $migration$
declare
  fn text:=pg_get_functiondef('public.record_central_onhold(uuid,text,jsonb,integer,integer,timestamptz)'::regprocedure);
begin
  if position('p_started>now()+interval ''30 seconds''' in fn)>0
    and position('p_started:=least(p_started,now());' in fn)>0 then return; end if;
  if position('p_started>now() or' in fn)=0
    or position('perform public.finalize_onhold_days();' in fn)=0 then
    raise exception 'Unexpected OH publication definition';
  end if;
  fn:=replace(fn,'p_started>now() or','p_started>now()+interval ''30 seconds'' or');
  fn:=replace(fn,'perform public.finalize_onhold_days();',
    'p_started:=least(p_started,now());'||chr(10)||'  perform public.finalize_onhold_days();');
  execute fn;
end $migration$;
