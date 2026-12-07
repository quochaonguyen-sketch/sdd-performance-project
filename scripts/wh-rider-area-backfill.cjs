// Resolve only blank/unknown WH areas by exact authoritative rider ID; preserve all other data.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),dotenv=require('dotenv');
for(const file of ['.env','.env.local'])Object.assign(process.env,dotenv.parse(fs.readFileSync(path.join('C:/code/sdd-performance-project',file))));
const {PrismaClient}=require('@prisma/client'),{createClient}=require('@supabase/supabase-js'),db=new PrismaClient();
const dir=process.argv[2];assert.ok(dir);fs.mkdirSync(dir,{recursive:true});
const archive=createClient(process.env.SUPABASE_ARCHIVE_URL,process.env.SUPABASE_ARCHIVE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const valid=area=>/^KV[1-5]$/.test(area||'');
const normalize=id=>{const value=String(id??'').trim();return /^[0-9]+$/.test(value)&&value.replace(/^0+/,'')?value.replace(/^0+/,''):null;};
const save=(name,value)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(value,null,2),{flag:'wx'});
function directory(rows){const candidates=new Map();for(const r of rows){const code=normalize(r.rider_code);if(code){if(!candidates.has(code))candidates.set(code,new Set());candidates.get(code).add(r.kv);}}return new Map([...candidates].filter(([,areas])=>areas.size===1&&valid([...areas][0])).map(([code,areas])=>[code,[...areas][0]]));}
function resolve(orders,roster){return orders.map(row=>!valid(row.area)&&roster.has(normalize(row.driver_id))?{...row,area:roster.get(normalize(row.driver_id))}:row);}
const stripped=row=>Object.fromEntries(Object.entries(row).filter(([key])=>key!=='area'));
(async()=>{
 const copies=[];
 for(let offset=0;;offset+=100){const read=await archive.from('operations_archive_days').select('*').eq('kind','wh').order('report_date').range(offset,offset+99).abortSignal(AbortSignal.timeout(20000));assert.ok(!read.error,'Archive preflight failed');copies.push(...read.data);if(read.data.length<100)break;}
 save('archive-before.json',copies);
 const outcome=await db.$transaction(async tx=>{
  await tx.$executeRawUnsafe("set local lock_timeout='10s'");await tx.$executeRawUnsafe('select pg_advisory_xact_lock(948251,21)');
  const roster=await tx.$queryRawUnsafe('select rider_code,kv from public.riders order by id');const areas=directory(roster);assert.ok(areas.size);save('roster.json',roster);
  const current=await tx.$queryRawUnsafe("select to_jsonb(s) snapshot from public.wh_tracking_snapshots s where station_id='4232'");save('primary-before.json',current.map(r=>r.snapshot));
  const [{body}]=await tx.$queryRawUnsafe("select pg_get_functiondef('public.publish_wh_tracking(uuid,text,text,jsonb,timestamptz)'::regprocedure) body");save('publisher-before.json',{body});
  const sql=fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261207073500_wh_rider_area_fallback.sql'),'utf8');const end=sql.indexOf('end $migration$;')+'end $migration$;'.length;await tx.$executeRawUnsafe(sql.slice(0,end));await tx.$executeRawUnsafe(sql.slice(end));
  const changed=[],unresolved=[];
  for(const {snapshot:s} of current){const orders=resolve(s.orders,areas);for(let i=0;i<orders.length;i++){const before=s.orders[i],after=orders[i];assert.deepEqual(stripped(after),stripped(before));if(after!==before){changed.push({day:s.report_date,shipment:after.shipment_id,driver_id:after.driver_id,area_before:before.area,area_after:after.area});}else if(!valid(after.area))unresolved.push({day:s.report_date,shipment:after.shipment_id,driver_id:after.driver_id});}
   if(JSON.stringify(orders)===JSON.stringify(s.orders))continue;
   assert.equal(await tx.$executeRawUnsafe('update public.wh_tracking_snapshots set orders=$3::jsonb where station_id=$1 and report_date=$2::date',s.station_id,s.report_date,JSON.stringify(orders)),1);
   const [read]=await tx.$queryRawUnsafe('select orders from public.wh_tracking_snapshots where station_id=$1 and report_date=$2::date',s.station_id,s.report_date);assert.deepEqual(read.orders,orders);
  }
  return {changed,unresolved,areas:[...areas]};
 },{timeout:120000});
 save('primary-result.json',outcome);
 let archiveChanged=0;const roster=new Map(outcome.areas);
 for(const s of copies){if(!Array.isArray(s.payload?.orders))continue;const orders=resolve(s.payload.orders,roster);const count=orders.filter((row,i)=>row!==s.payload.orders[i]).length;if(!count)continue;
  const write=await archive.from('operations_archive_days').update({payload:{...s.payload,orders}}).eq('kind','wh').eq('report_date',s.report_date).eq('version',s.version).select('payload').abortSignal(AbortSignal.timeout(25000));assert.ok(!write.error&&write.data.length===1,'Primary changed; archive write needs review');assert.deepEqual(write.data[0].payload.orders,orders);archiveChanged+=count;
 }
 const summary={verifiedAt:new Date().toISOString(),primaryOccurrencesUpdated:outcome.changed.length,uniqueShipmentsUpdated:new Set(outcome.changed.map(r=>r.shipment)).size,archiveOccurrencesUpdated:archiveChanged,unresolvedOccurrences:outcome.unresolved.length};
 save('result.json',summary);console.log(JSON.stringify(summary));
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>db.$disconnect());
