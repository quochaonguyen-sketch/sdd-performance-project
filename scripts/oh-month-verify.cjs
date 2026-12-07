// Read-only postcondition check against exact pre-commit rows, not just totals.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),dotenv=require('dotenv');
for(const file of ['.env','.env.local'])Object.assign(process.env,dotenv.parse(fs.readFileSync(path.join('C:/code/sdd-performance-project',file))));
const {PrismaClient}=require('@prisma/client'),db=new PrismaClient(),dir=process.argv[2];assert.ok(dir);
const read=name=>JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));
const plan=read('plan.json'),applied=read('applied.json'),snapshot=read('snapshot.json');
const key=row=>`${row.report_date}:${row.order_key}`;
(async()=>{
 assert.equal(applied.length,7,'All seven days must finish before final verification');
 const current=await db.$queryRawUnsafe("select to_jsonb(o) record from public.onhold_daily_orders o where report_date between '2026-12-01' and '2026-12-07'");
 const rows=new Map(current.map(r=>[key(r.record),r.record]));
 const changes=new Map(plan.rows.filter(r=>['exclude','rescue'].includes(r.decision)).map(r=>[key(r),r]));
 let untouched=0,excluded=0,rescued=0;
 for(const entry of applied){
  const before=read(entry.backup_file);
  for(const old of before.tables.onhold_daily_orders){
   const id=key(old),change=changes.get(id),now=rows.get(id);
   if(change?.decision==='exclude'){assert.ok(!now,'Excluded order reappeared');excluded++;continue;}
   assert.ok(now,'Unplanned order disappeared');
   if(change?.decision==='rescue'){
    assert.equal(now.rider_code,change.event_rider);
    const strip=row=>Object.fromEntries(Object.entries(row).filter(([k])=>!['rider_code','rider_name'].includes(k)));
    assert.deepEqual(strip(now),strip(old),'Rescue changed non-identity fields');rescued++;
   }else{assert.deepEqual(now,old,'Unaudited/unverified observation changed');untouched++;}
  }
 }
 assert.equal(excluded,plan.summary.counts.exclude);assert.equal(rescued,plan.summary.counts.rescue);
 const exclusions=await db.$queryRawUnsafe("select report_date::text,order_key from public.onhold_daily_exclusions where report_date between '2026-12-01' and '2026-12-07'");
 const blocked=new Set(exclusions.map(key));
 assert.ok(plan.rows.filter(r=>r.decision==='exclude').every(r=>blocked.has(key(r))),'Exclusion replay guard missing');
 const counts=await db.$queryRawUnsafe(`select r.report_date::text as day,r.total_orders,r.finalized_at,
 (select count(*)::int from public.onhold_daily_orders o where o.report_date=r.report_date) details,
 (select coalesce(sum(orders),0)::int from public.onhold_daily_pivot p where p.report_date=r.report_date) pivot,
 (select count(*)::int from public.onhold_daily_seen s where s.report_date=r.report_date) seen
 from public.onhold_daily_reports r where report_date between '2026-12-01' and '2026-12-07' order by report_date`);
 for(const r of counts){assert.equal(r.total_orders,r.details);assert.equal(r.details,r.pivot);assert.equal(r.details,r.seen);const old=snapshot.tables.onhold_daily_reports.find(x=>x.report_date.slice(0,10)===r.day);assert.equal(r.finalized_at?.getTime(),old.finalized_at?new Date(old.finalized_at).getTime():undefined,'Finalization state changed');}
 const result={verifiedAt:new Date().toISOString(),cutoff:plan.summary.cutoff,before:plan.summary.total,
  after:counts.reduce((n,r)=>n+r.total_orders,0),excluded,rescued,exactlyUnchanged:untouched,
  afterScoped:current.filter(r=>new Date(r.record.created_at)<=new Date(plan.summary.cutoff)).length,
  newerObservations:current.filter(r=>new Date(r.record.created_at)>new Date(plan.summary.cutoff)).length,
  unverifiedRetained:plan.summary.counts.unverified,preexistingExclusions:snapshot.tables.onhold_daily_exclusions.length,
  exclusionsAfter:exclusions.length,archiveDaysVerified:applied.filter(r=>r.archive==='verified').length,days:counts};
 assert.equal(result.before-result.excluded,result.afterScoped);
 assert.equal(result.exclusionsAfter,result.preexistingExclusions+result.excluded);
 fs.writeFileSync(path.join(dir,'verification.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>db.$disconnect());
