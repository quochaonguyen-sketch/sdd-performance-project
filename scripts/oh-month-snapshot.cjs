// Read-only evidence snapshot. Credentials are loaded in memory, never serialized.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const dotenv=require('dotenv');
for(const file of ['.env','.env.local']){const p=path.join('C:/code/sdd-performance-project',file);Object.assign(process.env,dotenv.parse(fs.readFileSync(p)));}
const {PrismaClient}=require('@prisma/client');
const db=new PrismaClient(),dir=process.argv[2];assert.ok(dir);
const cutoff='2026-12-07T05:47:43.000Z',from='2026-12-01';
(async()=>{
 fs.mkdirSync(dir,{recursive:true});assert.ok(!fs.existsSync(path.join(dir,'snapshot.json')),'Snapshot must not be overwritten');
 const snapshot=await db.$transaction(async tx=>{
  await tx.$executeRawUnsafe('set transaction read only');
  const data={from,cutoff,timezone:'Asia/Ho_Chi_Minh',station:'4232',tables:{}};
  for(const name of ['onhold_daily_reports','onhold_daily_orders','onhold_daily_seen','onhold_daily_pivot','onhold_daily_exclusions']){
   const records=await tx.$queryRawUnsafe(`select to_jsonb(t) as record from public.${name} t where report_date >= $1::date and report_date <= $2::date order by report_date`,from,'2026-12-07');
   data.tables[name]=records.map(r=>r.record);
  }
  data.roster=await tx.$queryRawUnsafe('select id,rider_code,name,full_name,kv,status from public.riders order by id');
  data.jobs=await tx.$queryRawUnsafe("select source_id,status,phase,requested_at,started_at,finished_at from public.data_source_jobs where source_id='onhold_daily' order by requested_at desc limit 10");
  data.workers=await tx.$queryRawUnsafe('select hostname,version,last_seen_at from public.data_source_workers order by last_seen_at desc limit 3');
  return data;
 },{timeout:120000,isolationLevel:"RepeatableRead"});
 const serialize=value=>JSON.stringify(value,(_,v)=>typeof v==='bigint'?v.toString():v);
 const text=serialize(snapshot);fs.writeFileSync(path.join(dir,'snapshot.json'),text,{flag:'wx'});
 fs.writeFileSync(path.join(dir,'snapshot.sha256'),crypto.createHash('sha256').update(text).digest('hex'));
 const orders=snapshot.tables.onhold_daily_orders.filter(r=>new Date(r.created_at)<=new Date(cutoff));
 fs.writeFileSync(path.join(dir,'orders.json'),serialize(orders),{flag:'wx'});
 const counts={};for(const r of orders){const d=new Date(r.report_date).toISOString().slice(0,10);counts[d]=(counts[d]||0)+1;}
 console.log(JSON.stringify({dir,cutoff,counts,total:orders.length,roster:snapshot.roster.length,tables:Object.fromEntries(Object.entries(snapshot.tables).map(([k,v])=>[k,v.length])),jobs:snapshot.jobs.slice(0,3),workers:snapshot.workers}));
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>db.$disconnect());

