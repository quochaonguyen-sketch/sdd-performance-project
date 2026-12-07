// Apply the user-approved hour mapping and SOC timestamp fallback to the production overlay.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=process.argv[2];assert.ok(root,'Pass the production source/release directory');
function edit(file,change){const p=path.join(root,file);fs.writeFileSync(p,change(fs.readFileSync(p,'utf8')));}
edit('lib/wh/model.ts',text=>{
 assert.ok(text.includes('export function whHourlyTrend('),'Production hourly model missing');
 text=text.replace('const firstHour = 0;','const firstHour = 6;').replace('const firstHour = WH_HANDOVER_SHIFTS[0].start;','const firstHour = 6;').replace('length: 24 - firstHour','length: 18 - firstHour');
 text=text.replace('const window = hours[hour - firstHour];','const window = hours[(hour < 6 || hour >= 18 ? 6 : hour) - firstHour];');
 if(!text.includes('export function whHandoverTimestamp(')){
  text=text.replace('soc_pending_at:string|null};','soc_pending_at:string|null;soc_received_at?:string|null};');
  text=text.replaceAll('order.soc_pending_at','whHandoverTimestamp(order)').replaceAll('r.soc_pending_at','whHandoverTimestamp(r)');
  text+='\nexport function whHandoverTimestamp(order: Pick<WhOrder, "soc_pending_at" | "soc_received_at">): string | null {\n  if (Number.isFinite(Date.parse(order.soc_pending_at ?? ""))) return order.soc_pending_at;\n  return Number.isFinite(Date.parse(order.soc_received_at ?? "")) ? order.soc_received_at ?? null : null;\n}\n';
 }
 return text;
});
edit('lib/wh/export.ts',text=>{
 if(!text.includes('sla, whHandoverTimestamp,'))text=text.replace('areaName, sla,','areaName, sla, whHandoverTimestamp,');
 return text.replaceAll('order.soc_pending_at','whHandoverTimestamp(order)');
});
edit('components/wh/wh-dashboard.tsx',text=>{
 if(!text.includes('  whHandoverTimestamp,'))text=text.replace('  whHandoverSlot,','  whHandoverSlot,\n  whHandoverTimestamp,');
 return text.replaceAll('order.soc_pending_at','whHandoverTimestamp(order)').replaceAll('r.soc_pending_at','whHandoverTimestamp(r)');
});
edit('components/wh/wh-daily-trend.tsx',text=>text.replace('00:00–24:00 · SLA giao 3 giờ','06:00–18:00 · Giờ đêm gộp vào 06:00–07:00 · SLA giao 3 giờ').replace('06:00–18:00 · SLA giao 3 giờ','06:00–18:00 · Giờ đêm gộp vào 06:00–07:00 · SLA giao 3 giờ').replace('Số liệu iPhone theo khung giờ từ 00:00 đến 24:00','Số liệu iPhone theo khung giờ từ 06:00 đến 18:00, giờ đêm gộp vào 06:00–07:00').replace('Số liệu iPhone theo khung giờ từ 06:00 đến 18:00</caption>','Số liệu iPhone theo khung giờ từ 06:00 đến 18:00, giờ đêm gộp vào 06:00–07:00</caption>'));
console.log('Applied: night handovers grouped into 06–07; pending SOC timestamp preferred, SOC received fallback.');
