// Fill only verified SOC_received milestones on existing WH snapshots. No status changes.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),dotenv=require('dotenv'),{spawnSync}=require('node:child_process');
for(const file of ['.env','.env.local'])Object.assign(process.env,dotenv.parse(fs.readFileSync(path.join('C:/code/sdd-performance-project',file))));
const {PrismaClient}=require('@prisma/client'),{createClient}=require('@supabase/supabase-js');
const db=new PrismaClient(),dir=process.argv[2];assert.ok(dir);
const archive=createClient(process.env.SUPABASE_ARCHIVE_URL,process.env.SUPABASE_ARCHIVE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const save=(name,data)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(data),{flag:'wx'});
(async()=>{
 fs.mkdirSync(dir,{recursive:true});
 const primary=await db.$queryRawUnsafe("select to_jsonb(t) record from public.wh_tracking_snapshots t where station_id='4232'");
 const copies=[];
 for(let offset=0;;offset+=100){const r=await archive.from('operations_archive_days').select('*').eq('kind','wh').like('version','wh-full:%').order('report_date').range(offset,offset+99).abortSignal(AbortSignal.timeout(20000));assert.ok(!r.error,'Archive read failed');copies.push(...r.data);if(r.data.length<100)break;}
 const records=primary.map(r=>r.record);save('primary-before.json',records);save('archive-before.json',copies);
 const ids=new Set([...records.flatMap(r=>r.orders),...copies.flatMap(r=>r.payload.orders)].filter(r=>!Number.isFinite(Date.parse(r.soc_pending_at??''))&&!Number.isFinite(Date.parse(r.soc_received_at??''))).map(r=>r.shipment_id));
 save('shipment-ids.json',[...ids]);
 const child=spawnSync('C:/code/sdd-web-data/.venv/Scripts/python.exe',['-X','utf8',path.join(__dirname,'wh-soc-received-read.py'),dir],{cwd:'C:/code/sdd-web-data',windowsHide:true,encoding:'utf8',timeout:1800000,env:{...process.env,PYTHONPATH:'C:/code/sdd-web-data'}});
 if(child.stdout)process.stdout.write(child.stdout);assert.equal(child.status,0,'SOC tracking lookup failed; no data changed');
 const evidence=JSON.parse(fs.readFileSync(path.join(dir,'tracking-evidence.json'),'utf8'));
 assert.equal(evidence.length,ids.size);assert.equal(new Set(evidence.map(r=>r.shipment_id)).size,ids.size);assert.ok(evidence.every(r=>ids.has(r.shipment_id)));
 const stamps=new Map(evidence.filter(r=>r.soc_received_at).map(r=>[r.shipment_id,r.soc_received_at]));
 console.log(JSON.stringify({candidates:ids.size,receivedFound:stamps.size,missing:evidence.length-stamps.size,apiErrorsRetained:evidence.filter(r=>!r.verified).length}));
 if(!process.argv.includes('--apply'))return;
 const results=await db.$transaction(async tx=>{
  await tx.$executeRawUnsafe("set local lock_timeout='10s'");await tx.$executeRawUnsafe('select pg_advisory_xact_lock(948251,21)');
  const [{body}]=await tx.$queryRawUnsafe("select pg_get_functiondef('public.publish_wh_tracking(uuid,text,text,jsonb,timestamptz)'::regprocedure) body");save('publisher-before.json',{body});
  for(const file of ['20261207063000_wh_soc_received_fallback.sql','20261207064500_wh_preserve_soc_received.sql']){
   const migration=fs.readFileSync(path.join(__dirname,'../supabase/migrations',file),'utf8');
   const end=migration.indexOf('end $migration$;')+'end $migration$;'.length;await tx.$executeRawUnsafe(migration.slice(0,end));await tx.$executeRawUnsafe(migration.slice(end));
  }
  const current=await tx.$queryRawUnsafe("select to_jsonb(t) record from public.wh_tracking_snapshots t where station_id='4232'");save('primary-precommit.json',current.map(r=>r.record));
  let changed=0;
  for(const {record:r} of current){
   const orders=r.orders.map(o=>!Number.isFinite(Date.parse(o.soc_pending_at??''))&&!Number.isFinite(Date.parse(o.soc_received_at??''))&&stamps.has(o.shipment_id)?{...o,soc_received_at:stamps.get(o.shipment_id)}:o);
   if(JSON.stringify(orders)===JSON.stringify(r.orders))continue;
   changed+=orders.filter((o,i)=>o!==r.orders[i]).length;
   assert.equal(await tx.$executeRawUnsafe("update public.wh_tracking_snapshots set orders=$3::jsonb where station_id=$1 and report_date=$2::date",r.station_id,r.report_date,JSON.stringify(orders)),1);
  }
  return {primaryRowsEnriched:changed};
 },{timeout:120000});
 let archiveChanged=0;
 for(const r of copies){
  const count=r.payload.orders.filter(o=>!Number.isFinite(Date.parse(o.soc_pending_at??''))&&!Number.isFinite(Date.parse(o.soc_received_at??''))&&stamps.has(o.shipment_id)).length;if(!count)continue;
  const orders=r.payload.orders.map(o=>!Number.isFinite(Date.parse(o.soc_pending_at??''))&&!Number.isFinite(Date.parse(o.soc_received_at??''))&&stamps.has(o.shipment_id)?{...o,soc_received_at:stamps.get(o.shipment_id)}:o);
  const version=r.version+':soc-received-v1';
  const update=await archive.from('operations_archive_days').update({version,payload:{...r.payload,orders}}).eq('kind','wh').eq('report_date',r.report_date).eq('version',r.version).select('version,payload').abortSignal(AbortSignal.timeout(25000));assert.ok(!update.error&&update.data.length===1,'Archive changed concurrently; review saved backup');
  assert.deepEqual(update.data[0].payload.orders,orders);archiveChanged+=count;
 }
 save('result.json',{...results,archiveRowsEnriched:archiveChanged,verifiedAt:new Date().toISOString()});
 console.log(JSON.stringify({...results,archiveRowsEnriched:archiveChanged}));
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>db.$disconnect());
