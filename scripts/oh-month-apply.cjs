// Apply a frozen, API-verified OH plan only. Default mode validates and rolls back.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),dotenv=require('dotenv');
for(const file of ['.env','.env.local'])Object.assign(process.env,dotenv.parse(fs.readFileSync(path.join('C:/code/sdd-performance-project',file))));
const {PrismaClient}=require('@prisma/client'),{createClient}=require('@supabase/supabase-js');
const project=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0],dbUrl=new URL(process.env.DATABASE_URL);
assert.ok(dbUrl.hostname.includes(project)||decodeURIComponent(dbUrl.username).includes(project),'Database project mismatch');
const dir=process.argv[2],apply=process.argv.includes('--apply');assert.ok(dir);
const db=new PrismaClient();
const read=file=>JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'));
const snapshot=read('snapshot.json'),plan=read('plan.json');
assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(dir,'snapshot.json'))).digest('hex'),fs.readFileSync(path.join(dir,'snapshot.sha256'),'utf8'));
assert.equal(plan.summary.cutoff,snapshot.cutoff);assert.equal(plan.rows.length,plan.summary.total);
const key=row=>`${String(row.report_date).slice(0,10)}:${row.order_key}`;
const original=new Map(snapshot.tables.onhold_daily_orders.map(r=>[key(r),r]));
assert.equal(new Set(plan.rows.map(key)).size,plan.rows.length,'Duplicate planned observations');
assert.ok(plan.rows.every(r=>original.has(key(r))),'Plan contains observations outside snapshot');
const expected=snapshot.tables.onhold_daily_orders.filter(r=>new Date(r.created_at)<=new Date(snapshot.cutoff));
assert.equal(plan.rows.length,expected.length,'Plan does not cover every scoped observation');
const roster=new Map(snapshot.roster.filter(r=>/^KV[1-5]$/.test(r.kv)).map(r=>[String(Number(r.rider_code)),r]));
const changes=plan.rows.filter(r=>['exclude','rescue'].includes(r.decision));
for(const row of changes){
 assert.ok(original.has(key(row)));assert.ok(row.report_date>='2026-12-01'&&row.report_date<='2026-12-07');
 assert.equal(row.reason,'exact_oh_event');assert.ok(row.onhold_at);
 assert.ok(new Date(row.captured_at)<=new Date(snapshot.cutoff));
 assert.ok(new Date(row.onhold_at)>=new Date('2026-12-01T00:00:00+07:00')&&new Date(row.onhold_at)<=new Date(snapshot.cutoff),'OH event outside audit month/cutoff');
 assert.equal(new Date(row.onhold_at).getTime(),Number(row.event_ctime)>1e10?Number(row.event_ctime):Number(row.event_ctime)*1000);
 assert.equal(roster.has(row.event_rider),row.decision==='rescue');
}
const serialize=value=>JSON.stringify(value,(_,v)=>typeof v==='bigint'?v.toString():v);
const save=(name,value)=>fs.writeFileSync(path.join(dir,name),serialize(value),{flag:'wx'});
async function verifyCounts(tx,day){
 const [r]=await tx.$queryRawUnsafe(`select
 (select count(*)::int from public.onhold_daily_orders where report_date=$1::date) details,
 (select coalesce(sum(orders),0)::int from public.onhold_daily_pivot where report_date=$1::date) pivot,
 (select count(*)::int from public.onhold_daily_seen where report_date=$1::date) seen,
 (select total_orders from public.onhold_daily_reports where report_date=$1::date) total`,day);
 assert.equal(r.details,r.pivot);assert.equal(r.details,r.seen);assert.equal(r.details,r.total);return r;
}
(async()=>{
 assert.ok(process.env.SUPABASE_ARCHIVE_URL&&process.env.SUPABASE_ARCHIVE_KEY);
 const archive=createClient(process.env.SUPABASE_ARCHIVE_URL,process.env.SUPABASE_ARCHIVE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 assert.notEqual(new URL(process.env.SUPABASE_ARCHIVE_URL).hostname,new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname);
 const copy=await archive.from('onhold_archive_days').select('*').gte('report_date','2026-12-01').lte('report_date','2026-12-07').abortSignal(AbortSignal.timeout(20000));
 assert.ok(!copy.error,'Archive preflight failed');
 if(!fs.existsSync(path.join(dir,'archive-before.json')))save('archive-before.json',copy.data);
 const days=[...new Set(changes.map(r=>r.report_date))].sort();
 if(apply){
  const checked=read('rollback-test.json');
  assert.equal(checked.length,days.length,'Rollback verification must finish for every affected day');
  for(const day of days){const check=checked.find(r=>r.day===day);assert.ok(check&&check.restore_test==='passed'&&check.restore_digest==='exact_match','Exact restore verification required');assert.equal(check.removed,changes.filter(r=>r.report_date===day&&r.decision==='exclude').length);assert.equal(check.rescued,changes.filter(r=>r.report_date===day&&r.decision==='rescue').length);}
 }
 const results=apply&&fs.existsSync(path.join(dir,'applied.json'))?read('applied.json'):[];
 for(const day of days){
  const rows=changes.filter(r=>r.report_date===day),remove=rows.filter(r=>r.decision==='exclude'),rescue=rows.filter(r=>r.decision==='rescue');
  let outcome=results.find(r=>r.day===day);
  if(outcome){
   await verifyCounts(db,day);
   const remaining=await db.$queryRawUnsafe('select order_key,rider_code from public.onhold_daily_orders where report_date=$1::date and order_key in (select jsonb_array_elements_text($2::jsonb))',day,JSON.stringify(rows.map(r=>r.order_key)));
   assert.equal(remaining.length,rescue.length,'Previously applied keys changed');
   assert.ok(remaining.every(r=>rescue.some(x=>x.order_key===r.order_key&&x.event_rider===r.rider_code)),'Previously rescued identities changed');
  }else try{outcome=await db.$transaction(async tx=>{
   await tx.$executeRawUnsafe("set local lock_timeout='10s'");
   await tx.$executeRawUnsafe('select pg_advisory_xact_lock(948251,8)');
   const jobs=await tx.$queryRawUnsafe("select status,phase from public.data_source_jobs where source_id='onhold_daily' and status in ('RUNNING','CANCEL_REQUESTED')");
   assert.equal(jobs.length,0,'OH job active; retry during an idle window');
   const [fn]=await tx.$queryRawUnsafe("select pg_get_functiondef('public.record_central_onhold(uuid,text,jsonb,integer,integer,timestamptz)'::regprocedure) as body");
   assert.ok(fn.body.includes('public.onhold_daily_exclusions'),'Publisher must enforce exclusions');
   const directory=await tx.$queryRawUnsafe("select rider_code,kv from public.riders where kv in ('KV1','KV2','KV3','KV4','KV5')");
   assert.deepEqual([...new Set(directory.map(r=>String(Number(r.rider_code))))].sort(),[...roster.keys()].sort(),'Roster changed since verification');
   const before=await verifyCounts(tx,day);
   const [originalDigest]=await tx.$queryRawUnsafe('select md5(jsonb_agg(to_jsonb(o) order by order_key)::text) digest from public.onhold_daily_orders o where report_date=$1::date',day);
   const backup={day,tables:{}};
   for(const table of ['onhold_daily_reports','onhold_daily_orders','onhold_daily_seen','onhold_daily_pivot','onhold_daily_exclusions']){
    const records=await tx.$queryRawUnsafe(`select to_jsonb(t) as record from public.${table} t where report_date=$1::date`,day);
    backup.tables[table]=records.map(r=>r.record);
   }
   const current=new Map(backup.tables.onhold_daily_orders.map(r=>[r.order_key,r]));
   for(const row of rows){const stored=current.get(row.order_key),old=original.get(key(row));assert.ok(stored,'Planned order no longer exists');assert.equal(stored.rider_code,old.rider_code);assert.equal(new Date(stored.created_at).getTime(),new Date(old.created_at).getTime());assert.equal(stored.onhold_at?new Date(stored.onhold_at).getTime():undefined,old.onhold_at?new Date(old.onhold_at).getTime():undefined);}
   const filename=`preapply-${apply?'live':'test'}-${day}-${Date.now()}.json`;save(filename,backup);
   const removed=await tx.$executeRawUnsafe('insert into public.onhold_daily_exclusions(report_date,order_key) select $1::date,value from jsonb_array_elements_text($2::jsonb) on conflict do nothing',day,JSON.stringify(remove.map(r=>r.order_key)));
   assert.equal(removed,remove.length,'Unexpected existing exclusions');
   const n=await tx.$executeRawUnsafe('delete from public.onhold_daily_orders where report_date=$1::date and order_key in (select jsonb_array_elements_text($2::jsonb))',day,JSON.stringify(remove.map(r=>r.order_key)));assert.equal(n,remove.length);
   const updated=rescue.map(r=>({order_key:r.order_key,rider_code:r.event_rider,rider_name:roster.get(r.event_rider).full_name||roster.get(r.event_rider).name||r.event_rider_name||r.event_rider}));
   const corrected=await tx.$executeRawUnsafe('update public.onhold_daily_orders o set rider_code=u.rider_code,rider_name=u.rider_name from jsonb_to_recordset($2::jsonb) u(order_key text,rider_code text,rider_name text) where o.report_date=$1::date and o.order_key=u.order_key',day,JSON.stringify(updated));assert.equal(corrected,rescue.length);
   await tx.$executeRawUnsafe('delete from public.onhold_daily_seen where report_date=$1::date and order_key in (select jsonb_array_elements_text($2::jsonb))',day,JSON.stringify(remove.map(r=>r.order_key)));
   await tx.$executeRawUnsafe('delete from public.onhold_daily_pivot where report_date=$1::date',day);
   await tx.$executeRawUnsafe('insert into public.onhold_daily_pivot(report_date,area,reason,hour,status,district,ward,rider_code,rider_name,reason_label,orders) select report_date,area,reason,hour,status,district,ward,rider_code,rider_name,reason_label,count(*)::int from public.onhold_daily_orders where report_date=$1::date group by report_date,area,reason,hour,status,district,ward,rider_code,rider_name,reason_label',day);
   await tx.$executeRawUnsafe('update public.onhold_daily_reports set total_orders=$2,input_count=$2,fetched_at=now() where report_date=$1::date',day,before.details-remove.length);
   const after=await verifyCounts(tx,day);assert.equal(after.total,before.total-remove.length);
   const result={day,before,after,removed:remove.length,rescued:rescue.length,backup_file:filename};
   if(!apply){
    // Also exercise the inverse operations before the outer transaction rolls back.
    const originals=backup.tables.onhold_daily_orders.filter(r=>remove.some(x=>x.order_key===r.order_key));
    const restored=await tx.$executeRawUnsafe('insert into public.onhold_daily_orders select * from jsonb_populate_recordset(null::public.onhold_daily_orders,$1::jsonb)',JSON.stringify(originals));assert.equal(restored,remove.length);
    await tx.$executeRawUnsafe('insert into public.onhold_daily_seen(report_date,order_key) select $1::date,value from jsonb_array_elements_text($2::jsonb)',day,JSON.stringify(remove.map(r=>r.order_key)));
    const restoreIds=backup.tables.onhold_daily_orders.filter(r=>rescue.some(x=>x.order_key===r.order_key)).map(r=>({order_key:r.order_key,rider_code:r.rider_code,rider_name:r.rider_name}));
    await tx.$executeRawUnsafe('update public.onhold_daily_orders o set rider_code=u.rider_code,rider_name=u.rider_name from jsonb_to_recordset($2::jsonb) u(order_key text,rider_code text,rider_name text) where o.report_date=$1::date and o.order_key=u.order_key',day,JSON.stringify(restoreIds));
    await tx.$executeRawUnsafe('delete from public.onhold_daily_exclusions where report_date=$1::date and order_key in (select jsonb_array_elements_text($2::jsonb))',day,JSON.stringify(remove.map(r=>r.order_key)));
    await tx.$executeRawUnsafe('delete from public.onhold_daily_pivot where report_date=$1::date',day);
    await tx.$executeRawUnsafe('insert into public.onhold_daily_pivot select * from jsonb_populate_recordset(null::public.onhold_daily_pivot,$1::jsonb)',JSON.stringify(backup.tables.onhold_daily_pivot));
    await tx.$executeRawUnsafe('update public.onhold_daily_reports set total_orders=$2,input_count=$2 where report_date=$1::date',day,before.total);
    assert.deepEqual(await verifyCounts(tx,day),before);result.restore_test='passed';
    const [restoredDigest]=await tx.$queryRawUnsafe('select md5(jsonb_agg(to_jsonb(o) order by order_key)::text) digest from public.onhold_daily_orders o where report_date=$1::date',day);
    assert.equal(restoredDigest.digest,originalDigest.digest,'Restored rows differ from original precision/values');result.restore_digest='exact_match';
    throw Object.assign(Error('Verified rollback'),{verified:result});
   }return result;
  },{timeout:120000});}catch(e){if(e.verified)outcome=e.verified;else throw e;}
  if(!results.some(r=>r.day===day))results.push(outcome);
  // Record a primary commit before attempting the separately hosted archive.
  fs.writeFileSync(path.join(dir,apply?'applied.json':'rollback-test.json'),serialize(results));
  if(apply&&day<'2026-12-07'){
   const [{payload}]=await db.$queryRawUnsafe('select public.read_onhold_pivot($1::date,$1::date) payload',day);
   const {packOHPivot,unpackOHPivot}=await import('../lib/onhold/transport.ts');const report=payload.reports[0];
   assert.ok(report.finalized_at);assert.equal(payload.cells.reduce((n,c)=>n+c.orders,0),report.total_orders);
   const publish=await archive.rpc('publish_onhold_archive_day',{p_day:day,p_fetched_at:report.fetched_at,p_finalized_at:report.finalized_at,p_payload:packOHPivot(payload)}).abortSignal(AbortSignal.timeout(25000));assert.ok(!publish.error,'Primary committed; archive publication failed');
   const check=await archive.from('onhold_archive_days').select('payload').eq('report_date',day).single().abortSignal(AbortSignal.timeout(20000));assert.ok(!check.error);
   const verified=unpackOHPivot(check.data.payload);assert.equal(verified.reports[0].fetched_at,report.fetched_at);assert.equal(verified.cells.reduce((n,c)=>n+c.orders,0),report.total_orders);outcome.archive='verified';
  }
  console.log(JSON.stringify(outcome));
  fs.writeFileSync(path.join(dir,apply?'applied.json':'rollback-test.json'),serialize(results));
 }
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>db.$disconnect());
