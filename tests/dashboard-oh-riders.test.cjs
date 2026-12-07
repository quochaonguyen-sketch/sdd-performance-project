const test=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
const {DatabaseSync}=require('node:sqlite');
const resolve=Module._resolveFilename,load=Module._load;
Module._resolveFilename=function(name,parent,...rest){return resolve.call(this,name.startsWith('@/')?path.join(process.cwd(),name.slice(2)):name,parent,...rest)};
Module._extensions['.ts']=function(module,file){module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file)};
let context=null,calls=[],failDelivery=false;
const ranking={rows:[],availableDays:14,completeDays:14,total:0};
Module._load=function(name,parent,...rest){
 if(name==='@/lib/auth/current-user')return {getCurrentUserContext:async()=>context};
 if(name==='@/lib/dashboard/oh-riders-server')return {readDeliveryOhRiders:async()=>{calls.push('delivery');if(failDelivery)throw Error('source unavailable');return ranking},readPickupOhRiders:async()=>{calls.push('pickup');return ranking}};
 return load.call(this,name,parent,...rest);
};
const {pickupOhRidersSql,pickupOhCoverageSql,rankOhRiders}=require('../lib/dashboard/oh-riders.ts');

test('Pickup uses latest rider per order/day across COT and preserves repeats on another day',()=>{
 const db=new DatabaseSync(':memory:');db.exec('create table pickup_onhold_reports(cutoff_at text,report_date text,cot text,order_count integer);create table pickup_onhold_chunks(cutoff_at text,chunk_no integer,payload text);');
 function report(date,cot,orders,count=orders.length){const key=date+cot;db.prepare('insert into pickup_onhold_reports values(?,?,?,?)').run(key,date,cot,count);if(orders.length)db.prepare('insert into pickup_onhold_chunks values(?,0,?)').run(key,JSON.stringify(orders));}
 const order=(order_id,rider_id,onhold_at)=>({order_id,rider_id,onhold_at});
 report('2026-12-05','COT1',[order('A','1','2026-12-05T12:00:00+07:00'),order('B','2','2026-12-05T12:00:00+07:00')]);
 report('2026-12-05','COT2',[order('A',3,'2026-12-05T16:00:00+07:00'),order('B','2','2026-12-05T12:00:00+07:00'),order('NONE',null,'2026-12-05T15:00:00+07:00')]);
 report('2026-12-06','COT1',[order('A','3','2026-12-06T12:00:00+07:00')]);report('2026-12-06','COT2',[]);
 report('2026-12-04','COT1',[order('OUT','9','2026-12-04T12:00:00+07:00')]);
 const rows=db.prepare(pickupOhRidersSql).all('2026-12-05','2026-12-06').map(r=>({...r}));
 assert.deepEqual(rows,[{code:'2',orders:1,days:1},{code:'3',orders:2,days:2}]);
 assert.equal(db.prepare(pickupOhCoverageSql).all('2026-12-05','2026-12-06').length,4);
 report('2026-12-07','COT1',[],5);
 const [missing]=db.prepare(pickupOhCoverageSql).all('2026-12-07','2026-12-07');assert.notEqual(missing.actual,missing.order_count);db.close();
});

test('ranking restricts SDD areas, sorts ties deterministically, limits top ten without reducing total',()=>{
 const rows=Array.from({length:12},(_,i)=>({code:String(i+1),name:'Rider',area:'KV1',orders:2,days:1}));
 rows.push({code:'outside',name:'Other',area:'KV6',orders:999,days:1});
 const result=rankOhRiders(rows,9,8);assert.equal(result.total,24);assert.equal(result.rows.length,10);assert.equal(result.rows[0].code,'1');assert.equal(result.completeDays,8);
});

test('API checks dashboard and each source permission before reads and isolates source errors',async()=>{
 const {GET}=require('../app/api/dashboard/oh-riders/route.ts');const req=()=>new Request('http://localhost/api/dashboard/oh-riders',{headers:{'x-dashboard-refresh':'1'}});
 assert.equal((await GET(req())).status,401);assert.deepEqual(calls,[]);
 context={profile:{role:'member',page_access:{dashboard:false},permissions:{}}};assert.equal((await GET(req())).status,403);assert.deepEqual(calls,[]);
 context.profile.page_access.dashboard=true;let body=await (await GET(req())).json();assert.equal(body.delivery.data,null);assert.equal(body.pickup.data,null);assert.deepEqual(calls,[]);
 context.profile.permissions.manage_pickup=true;body=await (await GET(req())).json();assert.deepEqual(calls,['pickup']);assert.equal(body.pickup.data.availableDays,14);assert.equal(body.delivery.data,null);
 context.profile.permissions.manage_performance=true;calls=[];failDelivery=true;body=await (await GET(req())).json();assert.deepEqual(calls.sort(),['delivery','pickup']);assert.ok(body.delivery.error);assert.ok(body.pickup.data);assert.equal((Date.parse(body.to)-Date.parse(body.from))/86400000,13);
});
