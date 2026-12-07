export type OhRider = { code: string; name: string; area: string; orders: number; days: number };
export type OhRiderRanking = { rows: OhRider[]; availableDays: number; completeDays: number; total: number };
export type OhRiderSource = { data: OhRiderRanking | null; error: string | null };
export type OhRiderReport = { from: string; to: string; delivery: OhRiderSource; pickup: OhRiderSource };

export function rankOhRiders(rows: OhRider[], availableDays: number, completeDays = availableDays): OhRiderRanking {
  const valid = rows.filter(row => row.orders > 0 && /^KV[1-5]$/.test(row.area));
  return { rows: valid.sort((a,b)=>b.orders-a.orders || a.code.localeCompare(b.code, 'en', {numeric:true})).slice(0,10),
    total: valid.reduce((n,row)=>n+row.orders,0), availableDays, completeDays };
}

export const pickupOhCoverageSql = `select r.report_date, r.cot, r.order_count,
  coalesce(sum(json_array_length(c.payload)),0) as actual
  from pickup_onhold_reports r left join pickup_onhold_chunks c on c.cutoff_at=r.cutoff_at
  where r.report_date between ? and ? group by r.cutoff_at`;

export const pickupOhRidersSql = `with observations as (
  select r.report_date, r.cot, cast(json_extract(o.value,'$.order_id') as text) as order_id,
    trim(cast(json_extract(o.value,'$.rider_id') as text)) as code, json_extract(o.value,'$.onhold_at') as onhold_at
  from pickup_onhold_reports r join pickup_onhold_chunks c on c.cutoff_at=r.cutoff_at,
    json_each(c.payload) o where r.report_date between ? and ?
), dedup as (
  select *,row_number() over(partition by report_date,order_id
    order by julianday(onhold_at) desc,cot desc) as position from observations
)
select code,count(*) as orders,count(distinct report_date) as days from dedup
where position=1 and code is not null and trim(code) not in ('','0','-','--','unknown')
group by code`;
