// Explicit, scoped reversal of this audit. Newer/unrelated OH observations are retained.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),dotenv=require('dotenv');
for(const file of ['.env','.env.local'])Object.assign(process.env,dotenv.parse(fs.readFileSync(path.join('C:/code/sdd-performance-project',file))));
const {PrismaClient}=require('@prisma/client'),{createClient}=require('@supabase/supabase-js');
const project=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0],dbUrl=new URL(process.env.DATABASE_URL);
assert.ok(dbUrl.hostname.includes(project)||decodeURIComponent(dbUrl.username).includes(project),'Database project mismatch');
const dir=process.argv[2];assert.ok(dir&&process.argv.includes('--restore'),'Requires audit directory and explicit --restore');
const plan=JSON.parse(fs.readFileSync(path.join(dir,'plan.json'),'utf8'));
const applied=JSON.parse(fs.readFileSync(path.join(dir,'applied.json'),'utf8'));
const db=new PrismaClient();
(async()=>{
 const archive=createClient(process.env.SUPABASE_ARCHIVE_URL,process.env.SUPABASE_ARCHIVE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 for(const entry of applied){
  const day=entry.day,backup=JSON.parse(fs.readFileSync(path.join(dir,entry.backup_file),'utf8'));
  const changes=plan.rows.filter(r=>r.report_date===day&&['exclude','rescue'].includes(r.decision));
  const keys=changes.filter(r=>r.decision==='exclude').map(r=>r.order_key);
  const restored=await db.$transaction(async tx=>{
   await tx.$executeRawUnsafe("set local lock_timeout='10s'");await tx.$executeRawUnsafe('select pg_advisory_xact_lock(948251,8)');
   const jobs=await tx.$queryRawUnsafe("select id from public.data_source_jobs where source_id='onhold_daily' and status in ('RUNNING','CANCEL_REQUESTED')");assert.equal(jobs.length,0,'OH job active');
   const original=backup.tables.onhold_daily_orders.filter(r=>keys.includes(r.order_key));assert.equal(original.length,keys.length);
   const inserted=await tx.$executeRawUnsafe('insert into public.onhold_daily_orders select * from jsonb_populate_recordset(null::public.onhold_daily_orders,$1::jsonb) on conflict do nothing',JSON.stringify(original));assert.equal(inserted,keys.length,'Orders already restored or changed');
   await tx.$executeRawUnsafe('insert into public.onhold_daily_seen(report_date,order_key) select $1::date,value from jsonb_array_elements_text($2::jsonb) on conflict do nothing',day,JSON.stringify(keys));
   await tx.$executeRawUnsafe('delete from public.onhold_daily_exclusions where report_date=$1::date and order_key in (select jsonb_array_elements_text($2::jsonb))',day,JSON.stringify(keys));
   const updates=changes.filter(r=>r.decision==='rescue').map(r=>{const old=backup.tables.onhold_daily_orders.find(o=>o.order_key===r.order_key);return {order_key:r.order_key,rider_code:old.rider_code,rider_name:old.rider_name,event_rider:r.event_rider};});
   const changed=await tx.$executeRawUnsafe('update public.onhold_daily_orders o set rider_code=u.rider_code,rider_name=u.rider_name from jsonb_to_recordset($2::jsonb) u(order_key text,rider_code text,rider_name text,event_rider text) where o.report_date=$1::date and o.order_key=u.order_key and o.rider_code=u.event_rider',day,JSON.stringify(updates));assert.equal(changed,updates.length,'A corrected rider changed after audit');
   await tx.$executeRawUnsafe('delete from public.onhold_daily_pivot where report_date=$1::date',day);
   await tx.$executeRawUnsafe('insert into public.onhold_daily_pivot(report_date,area,reason,hour,status,district,ward,rider_code,rider_name,reason_label,orders) select report_date,area,reason,hour,status,district,ward,rider_code,rider_name,reason_label,count(*)::int from public.onhold_daily_orders where report_date=$1::date group by report_date,area,reason,hour,status,district,ward,rider_code,rider_name,reason_label',day);
   await tx.$executeRawUnsafe('update public.onhold_daily_reports set total_orders=(select count(*) from public.onhold_daily_orders where report_date=$1::date),input_count=(select count(*) from public.onhold_daily_orders where report_date=$1::date),fetched_at=now() where report_date=$1::date',day);
   const [{payload}]=await tx.$queryRawUnsafe('select public.read_onhold_pivot($1::date,$1::date) payload',day);assert.equal(payload.cells.reduce((n,c)=>n+c.orders,0),payload.reports[0].total_orders);return payload;
  },{timeout:120000});
  if(day<'2026-12-07'){
   const {packOHPivot}=await import('../lib/onhold/transport.ts'),r=restored.reports[0];
   const result=await archive.rpc('publish_onhold_archive_day',{p_day:day,p_fetched_at:r.fetched_at,p_finalized_at:r.finalized_at,p_payload:packOHPivot(restored)}).abortSignal(AbortSignal.timeout(25000));assert.ok(!result.error,'Primary restored; archive needs resync');
  }
  console.log(JSON.stringify({restored:day,total:restored.reports[0].total_orders}));
 }
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>db.$disconnect());
