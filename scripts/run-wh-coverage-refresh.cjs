// Reserve only the requested WH source, atomically with its control-plane queue entry.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),dotenv=require('dotenv'),crypto=require('node:crypto'),os=require('node:os'),{spawn}=require('node:child_process');
for(const file of ['.env','.env.local'])Object.assign(process.env,dotenv.parse(fs.readFileSync(path.join('C:/code/sdd-performance-project',file))));
const {PrismaClient}=require('@prisma/client'),db=new PrismaClient(),dir=process.argv[2];assert.ok(dir);
(async()=>{
 fs.mkdirSync(dir,{recursive:true});assert.ok(!fs.existsSync(path.join(dir,'job.json')),'Do not reuse a run directory');
 const worker='csv-wh-'+crypto.randomUUID().slice(0,12),hostname=os.hostname(),day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date());
 const job=await db.$transaction(async tx=>{
  await tx.$executeRawUnsafe("set local lock_timeout='10s'");await tx.$executeRawUnsafe('select pg_advisory_xact_lock(948251,1)');
  const active=await tx.$queryRawUnsafe("select id from public.data_source_jobs where source_id='wh_tracking' and status in ('QUEUED','RUNNING','CANCEL_REQUESTED')");assert.equal(active.length,0,'WH already queued/running; wait for its current job');
  const before=await tx.$queryRawUnsafe('select to_jsonb(s) snapshot from public.wh_tracking_snapshots s where station_id=$1 and report_date=$2::date','4232',day);
  fs.writeFileSync(path.join(dir,'snapshot-before.json'),JSON.stringify(before),{flag:'wx'});
  await tx.$queryRawUnsafe('select public.pulse_data_source_worker($1,$2,$3,1)',worker,hostname,'wh1-csv1-once');
  const [{receipt}]=await tx.$queryRawUnsafe("select public.control_data_source('wh_tracking','run',$1::date,null::uuid) receipt",day);assert.ok(receipt.jobId);
  const rows=await tx.$queryRawUnsafe("update public.data_source_jobs set status='RUNNING',phase='fetching',worker_id=$2,started_at=now(),lease_until=now()+interval '2 minutes',message='Local worker: user CSV mapping refresh',events=events||jsonb_build_array(jsonb_build_object('at',now(),'message','WH worker nhận tác vụ với CSV được chỉ định')) where id=$1::uuid and source_id='wh_tracking' and status='QUEUED' returning id,source_id,worker_id,report_date::text,retry_count::int",receipt.jobId,worker);assert.equal(rows.length,1);
  return {...rows[0],hostname};
 },{timeout:30000});
 const file=path.join(dir,'job.json');fs.writeFileSync(file,JSON.stringify(job),{flag:'wx'});console.log(JSON.stringify({job:job.id,source:job.source_id,day:job.report_date}));
 const child=spawn('C:/code/sdd-web-data/.venv/Scripts/python.exe',['-X','utf8','-m','sdd_data.wh_once',file],{cwd:'C:/code/sdd-web-data',windowsHide:true,stdio:'inherit'});
 const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve);});assert.equal(code,0,'WH job failed; inspect saved source-run.log');
 const [state]=await db.$queryRawUnsafe('select status,phase,finished_at from public.data_source_jobs where id=$1::uuid',job.id);assert.equal(state.status,'SUCCEEDED');console.log(JSON.stringify(state));
 fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(state));
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>db.$disconnect());
