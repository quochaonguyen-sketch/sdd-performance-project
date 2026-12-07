// Recheck every retained order, preserving first-observation dimensions and later deliveries.
const {PrismaClient}=require('@prisma/client');
const {spawn}=require('node:child_process');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const db=new PrismaClient();
const dayNow=()=>new Date(Date.now()+7*3600000).toISOString().slice(0,10);
async function scan(orders,day){
 const root=process.env.SDD_WORKER_DIR||'C:/code/sdd-web-data';
 return new Promise((resolve,reject)=>{
  const child=spawn(path.join(root,'.venv/Scripts/python.exe'),['-X','utf8','-m','sdd_data.onhold_recheck','--day',day],{cwd:root,windowsHide:true,stdio:['pipe','pipe','pipe']});
  let out='',err='';child.stdout.on('data',b=>{out+=b.toString('utf8')});child.stderr.on('data',b=>{const chunk=b.toString('utf8');err+=chunk;for(const line of chunk.split('\n'))if(/^OH progress: \d+\/\d+\s*$/.test(line))console.log(line.trim())});
  child.on('error',()=>reject(Error('Cannot start OH reader')));
  const timer=setTimeout(()=>{child.kill();reject(Error('OH lookup timed out; no changes made'))},1800000);
  child.on('close',code=>{clearTimeout(timer);if(code!==0)return reject(Error(err.split('\n').filter(l=>l.startsWith('OH ')).join(' ')||'OH lookup failed; no changes made'));try{resolve(JSON.parse(out))}catch{reject(Error('Invalid OH lookup response'))}});
  child.stdin.end(JSON.stringify(orders));
 });
}
(async()=>{
 const ref=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0],url=new URL(process.env.DATABASE_URL);
 assert.ok(url.hostname.includes(ref)||decodeURIComponent(url.username).includes(ref),'Database project mismatch');
 const startedDay=dayNow(),day=process.argv.find(a=>a.startsWith('--day='))?.slice(6)||startedDay;
 assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(day)&&new Date(day).toISOString().slice(0,10)===day);
 assert.ok(day<=startedDay&&day>=new Date(Date.parse(startedDay)-6*86400000).toISOString().slice(0,10),'OH details retained for seven days only');
 const order=process.argv.find(a=>a.startsWith('--order='))?.slice(8),status=process.argv.find(a=>a.startsWith('--status='))?.slice(9);
 assert.ok(!status||['1','5'].includes(status),'Invalid status');
 const outsideRoster=process.argv.includes('--outside-roster');
 let orders=await db.$queryRawUnsafe("select order_key,order_code,rider_code,created_at,onhold_at,hour,status from public.onhold_daily_orders o where report_date=$1::date and (not $2::boolean or not exists(select 1 from public.riders r where r.rider_code=o.rider_code and r.kv in ('KV1','KV2','KV3','KV4','KV5'))) order by order_key",day,outsideRoster);
 orders=orders.filter(r=>(!order||r.order_code===order)&&(!status||String(r.status)===status));
 assert.ok(orders.length,'No OH orders in requested scope');
 let archive;
 if(day<startedDay&&process.argv.includes('--apply')){
  const {createClient}=require('@supabase/supabase-js');
  assert.ok(process.env.SUPABASE_ARCHIVE_URL&&process.env.SUPABASE_ARCHIVE_KEY,'Archive configuration required for historical correction');
  assert.notEqual(new URL(process.env.SUPABASE_ARCHIVE_URL).hostname,new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname);
  archive=createClient(process.env.SUPABASE_ARCHIVE_URL,process.env.SUPABASE_ARCHIVE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  const probe=await archive.from('onhold_archive_days').select('report_date').eq('report_date',day).abortSignal(AbortSignal.timeout(15000));
  assert.ok(!probe.error,'Archive must be available before correcting history');
 }
 console.log('Checking all',orders.length,'OH orders for',day);
 const result=await scan(orders,day);assert.equal(result.day,day);assert.equal(dayNow(),startedDay);assert.equal(result.checked,orders.length);
 assert.equal(result.project,ref,'Worker project mismatch');assert.equal(result.station,'4232','Worker station mismatch');
 const keys=result.remove_keys;assert.equal(new Set(keys).size,keys.length);assert.ok(keys.every(k=>orders.some(o=>o.order_key===k)));
 const updates=result.rider_updates??[];
 assert.equal(new Set(updates.map(r=>r.order_key)).size,updates.length);
 assert.ok(updates.every(r=>orders.some(o=>o.order_key===r.order_key)&&!keys.includes(r.order_key)&&/^\d+$/.test(r.rider_code)));
 console.log(JSON.stringify({...result,remove_keys:undefined,rider_updates:undefined,remove_count:keys.length,corrected_riders:updates.length}));
 if(!process.argv.includes('--apply')||(!keys.length&&!updates.length))return;
 const outcome=await db.$transaction(async tx=>{
  await tx.$executeRawUnsafe("set local lock_timeout='10s'");
  await tx.$executeRawUnsafe('select pg_advisory_xact_lock(948251,8)');
  // The exclusion is applied inside the publisher, including legacy workers' order inserts.
  const migration=fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261204110000_onhold_excluded_orders.sql'),'utf8');
  const start=migration.indexOf('do $migration$'),end=migration.indexOf('end $migration$;')+'end $migration$;'.length;
  for(const statement of migration.slice(0,start).split(';').filter(s=>s.trim()))await tx.$executeRawUnsafe(statement);
  await tx.$executeRawUnsafe(migration.slice(start,end));
  await tx.$executeRawUnsafe(migration.slice(end));
  const [report]=await tx.$queryRawUnsafe('select finalized_at,total_orders from public.onhold_daily_reports where report_date=$1::date for update',day);
  assert.ok(report&&dayNow()===startedDay,'Report must exist and scan must remain on same calendar day');
  assert.ok(day<startedDay?report.finalized_at:!report.finalized_at,'Unexpected finalization state');
  const [before]=await tx.$queryRawUnsafe('select count(*)::int n from public.onhold_daily_orders where report_date=$1::date',day);
  const [pivot]=await tx.$queryRawUnsafe('select coalesce(sum(orders),0)::int n from public.onhold_daily_pivot where report_date=$1::date',day);
  assert.equal(before.n,report.total_orders);assert.equal(before.n,pivot.n,'Order details must fully cover cumulative pivot');
  await tx.$executeRawUnsafe('insert into public.onhold_daily_exclusions(report_date,order_key) select $1::date,jsonb_array_elements_text($2::jsonb) on conflict do nothing',day,JSON.stringify(keys));
  const removed=await tx.$executeRawUnsafe("delete from public.onhold_daily_orders o where report_date=$1::date and order_key in (select jsonb_array_elements_text($2::jsonb))",day,JSON.stringify(keys));
  assert.equal(removed,keys.length,'Order list changed; rerun lookup');
  const corrected=await tx.$executeRawUnsafe('update public.onhold_daily_orders o set rider_code=u.rider_code,rider_name=u.rider_name from jsonb_to_recordset($2::jsonb) u(order_key text,rider_code text,rider_name text) where o.report_date=$1::date and o.order_key=u.order_key and exists(select 1 from public.riders r where r.rider_code=u.rider_code)',day,JSON.stringify(updates));
  assert.equal(corrected,updates.length,'Rider directory changed; rerun lookup');
  await tx.$executeRawUnsafe('delete from public.onhold_daily_seen where report_date=$1::date and order_key in (select jsonb_array_elements_text($2::jsonb))',day,JSON.stringify(keys));
  await tx.$executeRawUnsafe('delete from public.onhold_daily_pivot where report_date=$1::date',day);
  await tx.$executeRawUnsafe('insert into public.onhold_daily_pivot(report_date,area,reason,hour,status,district,ward,rider_code,rider_name,reason_label,orders) select report_date,area,reason,hour,status,district,ward,rider_code,rider_name,reason_label,count(*)::int from public.onhold_daily_orders where report_date=$1::date group by report_date,area,reason,hour,status,district,ward,rider_code,rider_name,reason_label',day);
  await tx.$executeRawUnsafe('update public.onhold_daily_reports set total_orders=$2,input_count=$2,fetched_at=now() where report_date=$1::date',day,before.n-removed);
  const [check]=await tx.$queryRawUnsafe('select (select count(*)::int from public.onhold_daily_orders where report_date=$1::date) details,(select sum(orders)::int from public.onhold_daily_pivot where report_date=$1::date) pivot,(select count(*)::int from public.onhold_daily_seen where report_date=$1::date) seen',day);
  assert.equal(check.details,before.n-removed);assert.equal(check.pivot,check.details);assert.equal(check.seen,check.details);
  if(process.argv.includes('--test'))throw Object.assign(Error('rollback'),{verification:check});
  return {removed,corrected,total:check.details};
 },{timeout:60000});
 console.log('Applied OH correction:',JSON.stringify(outcome));
 if(archive){
  const [{payload}]=await db.$queryRawUnsafe('select public.read_onhold_pivot($1::date,$1::date) payload',day);
  const report=payload.reports[0];
  assert.equal(payload.cells.reduce((n,c)=>n+c.orders,0),report.total_orders);
  const {packOHPivot,unpackOHPivot}=await import('../lib/onhold/transport.ts');
  const published=await archive.rpc('publish_onhold_archive_day',{p_day:day,p_fetched_at:report.fetched_at,p_finalized_at:report.finalized_at,p_payload:packOHPivot(payload)}).abortSignal(AbortSignal.timeout(25000));
  assert.ok(!published.error,'Primary corrected; archive sync failed. Rerun archive sync.');
  const copy=await archive.from('onhold_archive_days').select('payload').eq('report_date',day).single().abortSignal(AbortSignal.timeout(15000));
  assert.ok(!copy.error);
  const verified=unpackOHPivot(copy.data.payload);
  assert.equal(verified.reports[0].fetched_at,report.fetched_at);assert.equal(verified.reports[0].total_orders,report.total_orders);
  assert.equal(verified.cells.reduce((n,c)=>n+c.orders,0),report.total_orders);
  console.log('Archive corrected and verified:',day,report.total_orders);
 }
})().catch(e=>{if(e.verification)console.log('Repair verified and rolled back:',JSON.stringify(e.verification));else{console.error(e.message);process.exitCode=1}}).finally(()=>db.$disconnect());
