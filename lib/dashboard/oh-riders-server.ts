import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { withPerformanceDatabase } from '@/lib/performance/database';
import { pickupOhCoverageSql, pickupOhRidersSql, rankOhRiders, type OhRider } from './oh-riders';

export function readDeliveryOhRiders(from: string, to: string) {
  return withPerformanceDatabase(async db => {
    const days = await db.$queryRawUnsafe<{day:string}[]>(
      'select report_date::text as day from public.onhold_daily_reports where report_date between $1::date and $2::date',from,to);
    const rows = await db.$queryRawUnsafe<OhRider[]>(`select p.rider_code as code,
      coalesce(nullif(max(r.full_name),''),nullif(max(r.name),''),max(p.rider_name),p.rider_code) as name,
      r.kv as area,sum(p.orders)::int as orders,count(distinct p.report_date)::int as days
      from public.onhold_daily_pivot p join public.riders r on r.rider_code=p.rider_code
      where p.report_date between $1::date and $2::date and r.kv in ('KV1','KV2','KV3','KV4','KV5')
      group by p.rider_code,r.kv`,from,to);
    return rankOhRiders(rows,days.length);
  });
}

type D1 = { prepare(sql:string): { bind(...args:string[]): { all<T>():Promise<{results:T[]}> } } };
export async function readPickupOhRiders(from: string, to: string) {
  const {env} = await getCloudflareContext({async:true});
  const db = (env as { BACKLOG_HISTORY?: D1 }).BACKLOG_HISTORY;
  if (!db) throw Error('Pickup OH archive unavailable');
  const coverage = await db.prepare(pickupOhCoverageSql).bind(from,to)
    .all<{report_date:string;cot:string;order_count:number;actual:number}>();
  if (coverage.results.some(row=>row.actual!==row.order_count)) throw Error('Pickup OH archive incomplete');
  const records = await db.prepare(pickupOhRidersSql).bind(from,to).all<{code:string;orders:number;days:number}>();
  const ids = records.results.map(row=>row.code);
  const profiles = ids.length ? await withPerformanceDatabase(db=>db.$queryRawUnsafe<{code:string;name:string;area:string}[]>(
    `select rider_code as code,coalesce(nullif(full_name,''),nullif(name,''),rider_code) as name,kv as area
      from public.riders where rider_code=any($1::text[]) and kv in ('KV1','KV2','KV3','KV4','KV5')`,ids)) : [];
  const riders = new Map(profiles.map(row=>[row.code,row]));
  const days = new Map<string,Set<string>>();
  for (const row of coverage.results) {
    const cots = days.get(row.report_date) ?? new Set<string>();
    cots.add(row.cot); days.set(row.report_date,cots);
  }
  return rankOhRiders(records.results.flatMap(row=> {
    const rider = riders.get(row.code);
    return rider ? [{...row,...rider}] : [];
  }),days.size,[...days.values()].filter(cots=>cots.size===2).length);
}
