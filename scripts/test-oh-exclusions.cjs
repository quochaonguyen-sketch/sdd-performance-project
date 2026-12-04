const {PrismaClient}=require('@prisma/client');
const fs=require('node:fs');
const {randomUUID,randomBytes}=require('node:crypto');
const assert=require('node:assert/strict');
const db=new PrismaClient(),rollback=Error('rollback');
(async()=>{
 try {await db.$transaction(async tx=>{
  await tx.$executeRawUnsafe('select pg_advisory_xact_lock(948251,1)');
  await tx.$executeRawUnsafe('select pg_advisory_xact_lock(948251,8)');
  const [active]=await tx.$queryRawUnsafe("select count(*)::int n from public.data_source_jobs where source_id='onhold_daily' and status in ('QUEUED','RUNNING','CANCEL_REQUESTED')");
  assert.equal(active.n,0,'Wait for active OH job before testing');
  const migration=fs.readFileSync('supabase/migrations/20261204110000_onhold_excluded_orders.sql','utf8');
  const start=migration.indexOf('do $migration$'),end=migration.indexOf('end $migration$;')+'end $migration$;'.length;
  for(const statement of migration.slice(0,start).split(';').filter(s=>s.trim()))await tx.$executeRawUnsafe(statement);
  await tx.$executeRawUnsafe(migration.slice(start,end));
  const [report]=await tx.$queryRawUnsafe("select report_date::text as report_day,total_orders from public.onhold_daily_reports where report_date=(now() at time zone 'Asia/Ho_Chi_Minh')::date and finalized_at is null");
  assert.ok(report);
  report.day=report.report_day;
  const [cell]=await tx.$queryRawUnsafe('select area,reason,hour,status,district,ward,rider_code,rider_name,reason_label from public.onhold_daily_pivot where report_date=$1::date limit 1',report.day);
  const blocked=randomBytes(32).toString('hex'),valid=randomBytes(32).toString('hex'),job=randomUUID();
  await tx.$executeRawUnsafe("insert into public.data_source_jobs(id,source_id,report_date,status,phase,worker_id,lease_until) values($1::uuid,'onhold_daily',$2::date,'RUNNING','publishing','qa-oh-exclusions',now()+interval '5 minutes')",job,report.day);
  await tx.$executeRawUnsafe('insert into public.onhold_daily_exclusions(report_date,order_key) values($1::date,$2)',report.day,blocked);
  const events=[{...cell,order_key:blocked,order_code:'QA-BLOCKED'},{...cell,order_key:valid,order_code:'QA-VALID'}];
  for(const expected of [1,0]){
   const [r]=await tx.$queryRawUnsafe("select public.record_central_onhold($1::uuid,'qa-oh-exclusions',$2::jsonb,2,0,now()) result",job,JSON.stringify(events));
   assert.equal(r.result.new_orders,expected);assert.equal(r.result.total_orders,report.total_orders+1);
  }
  const [check]=await tx.$queryRawUnsafe('select (select count(*)::int from public.onhold_daily_orders where report_date=$1::date and order_key=$2) details,(select count(*)::int from public.onhold_daily_seen where report_date=$1::date and order_key=$2) seen',report.day,blocked);
  assert.equal(check.details,0);assert.equal(check.seen,0);
  const [acl]=await tx.$queryRawUnsafe("select has_table_privilege('anon','public.onhold_daily_exclusions','SELECT') exposed");assert.equal(acl.exposed,false);
  throw rollback;
 },{timeout:60000});}catch(e){if(e!==rollback)throw e;}
 console.log('Exclusion, valid event, retry, details and permission tests passed; all changes rolled back.');
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>db.$disconnect());
