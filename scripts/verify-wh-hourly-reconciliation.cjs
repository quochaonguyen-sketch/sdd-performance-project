// Verify the production-source model with the exact reported 270-vs-263 regression.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),ts=require('typescript'),Module=require('node:module');
const root=process.argv[2];assert.ok(root,'Pass the production release/source directory');
const file=path.join(path.resolve(root),'lib/wh/model.ts'),mod=new Module(file,module);
mod.filename=file;mod.paths=Module._nodeModulePaths(path.dirname(file));
mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {whHourlyTrend,handoverSla,whHandoverTimestamp,whReportDate}=mod.exports;
function order(index,hour,late=false){const stamp=`2026-12-06T${String(hour).padStart(2,'0')}:10:00+07:00`;return {shipment_id:String(index),tracking_number:String(index),raw_status:'Delivered',area:index%2?'KV1':'KV2',driver_id:String(index%107+1),driver_name:'Fixture rider',soc_pending_at:stamp,received_at:stamp,delivered_at:new Date(Date.parse(stamp)+(late?4:2)*3600000).toISOString()};}
const orders=Array.from({length:263},(_,i)=>({...order(i,7,i>=150),raw_status:i>=259?'Delivering':'Delivered'}));
for(let i=0;i<7;i++)orders.push({...order(263+i,i<3?i:18+i-3,true),driver_id:i===0?'108':'1'});
const hours=whHourlyTrend(orders);assert.deepEqual(hours.map(r=>r.hour),Array.from({length:12},(_,i)=>i+6));
const volumes=hours.flatMap(r=>Object.values(r.areas));
const sum=key=>volumes.reduce((n,r)=>n+r[key],0),riders=new Set(volumes.flatMap(r=>r.riderIds));
assert.deepEqual({total:sum('total'),delivered:sum('delivered'),ontime:sum('ontime'),late:sum('late'),riders:riders.size},{total:270,delivered:266,ontime:150,late:116,riders:108});
const cot=handoverSla(orders);
for(const metric of ['total','delivered','ontime','late'])assert.equal(cot.flatMap(w=>Object.values(w.areas)).reduce((n,v)=>n+v[metric],0),sum(metric));
for(const area of ['KV1','KV2'])for(const metric of ['total','delivered','ontime','late'])assert.equal(hours.reduce((n,h)=>n+(h.areas[area]?.[metric]||0),0),cot.reduce((n,w)=>n+w.areas[area][metric],0));
for(const hour of [0,5,6,12,13,17,18,23])assert.equal(Object.values(whHourlyTrend([order(hour,hour)]).find(r=>r.hour===(hour<6||hour>=18?6:hour)).areas).reduce((n,v)=>n+v.total,0),1);
assert.equal(whHourlyTrend([{...order(1,7),soc_pending_at:null}]).flatMap(h=>Object.values(h.areas)).length,0);
const fallback={...order(900,8),soc_pending_at:null,soc_received_at:'2026-12-06T08:10:00+07:00',received_at:'2026-12-08T22:00:00+07:00'};
assert.equal(whHandoverTimestamp(fallback),fallback.soc_received_at);assert.equal(whReportDate(fallback),'2026-12-06');
assert.equal(whHourlyTrend([fallback]).find(r=>r.hour===8).areas.KV2.ontime,1);
assert.equal(whHandoverTimestamp({...fallback,soc_pending_at:'bad'}),fallback.soc_received_at);
assert.equal(whHandoverTimestamp({...fallback,soc_pending_at:'2026-12-06T07:10:00+07:00'}),'2026-12-06T07:10:00+07:00');
console.log('Passed: 270/266/150/116/108 reconcile; night hours fold into 06–07; actual timestamps/SLA preserved; SOC received fallback never uses LMHub received.');
