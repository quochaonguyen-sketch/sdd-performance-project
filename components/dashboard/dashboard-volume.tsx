"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, PackageCheck, Truck } from "lucide-react";
import { compareVolumeFc, type HubFc } from "@/lib/dashboard/hub-fc";
import { shiftVolumeDay, type DashboardVolumeData } from "@/lib/dashboard/volume-overview";
import { OPERATING_AREAS } from "@/lib/locations/operating-areas";
import { SpotlightSheen } from "./dashboard-spotlight";
import { DashboardFc } from "./dashboard-fc";
import s from "./dashboard-volume.module.css";

const fmt = (n: number | null | undefined) => n == null ? "—" : n.toLocaleString("vi-VN");
const dateLabel = (day: string) => `${day.slice(8,10)}/${day.slice(5,7)}`;
const percent = new Intl.NumberFormat("vi-VN", { style: "percent", maximumFractionDigits: 1 });
const fmtRate = (rate: number | null) => rate === null ? "—" : percent.format(rate);

export function DashboardVolume({ source, loading, fc }: {
  source?: { data: DashboardVolumeData | null; error: string | null };
  loading: boolean;
  fc?: { data: HubFc | null; error: string | null };
}) {
  const [days,setDays]=useState(7);
  const [date, setDate] = useState("");
  const data=source?.data, delivery=data?.delivery.data?.latest, pickup=data?.pickup.data?.latest;
  const today = data?.today ?? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
  const selectedDate = date || shiftVolumeDay(today, -1);
  const getComparison = (day: string) => compareVolumeFc(
    fc?.data?.rows.find(row => row.date === day),
    data?.delivery.data?.daily.find(row => row.date === day)?.total ?? null,
    data?.pickup.data?.daily.find(row => row.date === day)?.total ?? null,
  );
  const sameDate=!!delivery && !!pickup && delivery.date===pickup.date;
  const total=sameDate ? delivery.total+pickup.total : null;
  const deliveryShare=total && delivery ? delivery.total/total*100 : null;
  const points=(data?.delivery.data?.daily ?? data?.pickup.data?.daily ?? []).slice(-days).map(row=>({date:row.date,delivery:data?.delivery.data?.daily.find(r=>r.date===row.date)?.total ?? null,pickup:data?.pickup.data?.daily.find(r=>r.date===row.date)?.total ?? null}));
  const chartReady = points.some(row => row.delivery !== null || row.pickup !== null);
  const highest = Math.max(1, ...points.flatMap(row => [row.delivery ?? 0, row.pickup ?? 0]));
  const tickUnit = Math.max(1, 10 ** Math.floor(Math.log10(highest / 4)) / 2);
  const step = Math.ceil(highest / (4 * tickUnit)) * tickUnit;
  const chartMax = step * 4;
  return <div className={s.volume}>
    <div className={s.analysis}>
      <article className={s.cards} data-dashboard-spotlight="volume-total" data-spotlight-value={String(total)}>
        <span>Tổng sản lượng giao nhận</span><strong>{fmt(total)}</strong><small>{sameDate ? `${dateLabel(delivery.date)} · ${delivery.date===data?.today ? "Hôm nay" : "Ngày có dữ liệu gần nhất của hai nguồn"}` : "Tổng chỉ hiển thị khi hai nguồn cùng ngày"}</small>
        <div className={s.share} aria-hidden="true"><i style={{width:`${deliveryShare??0}%`}}/><b style={{width:`${deliveryShare==null?0:100-deliveryShare}%`}}/></div>
        <div className={s.sources}>
          {([{ key: "delivery", label: "Delivery", value: delivery, share: deliveryShare, href: "/volume/delivery", icon: Truck },
            { key: "pickup", label: "Pickup", value: pickup, share: deliveryShare === null ? null : 100 - deliveryShare, href: "/volume/pickup", icon: PackageCheck }] as const).map(item =>
            <Link key={item.key} href={item.href} className={s.source} data-series={item.key} data-dashboard-spotlight={`volume-${item.key}`} data-spotlight-value={String(item.value?.total)}>
              <span className={s.sourceLabel}><item.icon size={16} aria-hidden="true" />{item.label}<ArrowUpRight size={13} aria-hidden="true" /></span>
              <span className={s.sourceValue}><strong>{fmt(item.value?.total)}</strong>{item.share !== null && <span>{fmtRate(item.share / 100)}</span>}</span>
              <small>{item.value ? dateLabel(item.value.date) : loading ? "Đang tải…" : "Chưa có sản lượng"}</small>
              <SpotlightSheen />
            </Link>)}
        </div>
        <SpotlightSheen />
      </article>
      <DashboardFc source={fc} selectedDate={selectedDate} onDateChange={setDate} getComparison={getComparison}>
      {(source?.error || data?.delivery.error || data?.pickup.error) && <p className={s.warning} role="status">Chưa tải đủ dữ liệu Volume. Bạn có thể bấm Làm mới để thử lại.</p>}
      <section className={`${s.panel} ${s.trendPanel}`} aria-label="Xu hướng sản lượng Delivery và Pickup">
        <div className={s.heading}><div><h3>Sản lượng theo ngày</h3><p>Chọn ngày để đối chiếu chi tiết FC của MP và WH.</p></div><div className={s.toggle} role="group" aria-label="Số ngày xem sản lượng">{[7,14].map(n=><button key={n} type="button" aria-pressed={days===n} onClick={()=>setDays(n)}>{n} ngày</button>)}</div></div>
        {chartReady ? <>
          <div className={s.legend}><span><i aria-hidden="true" />Delivery</span><span><i aria-hidden="true" />Pickup</span><span className={s.fcLegend}>% FC theo ngày</span></div>
          <div className={s.chart} role="region" aria-label="Biểu đồ sản lượng theo ngày" tabIndex={0} style={{ gridTemplateColumns: `52px repeat(${points.length},minmax(84px,1fr))` }}>
            <div className={s.axis} aria-hidden="true">{[4, 3, 2, 1, 0].map(tick => <span key={tick}>{fmt(step * tick)}</span>)}</div>
            {points.map(row => {
              const comparison = getComparison(row.date);
              return <button key={row.date} type="button" className={s.day} aria-pressed={selectedDate === row.date} onClick={() => setDate(row.date)}>
                <span className={s.bars}>
                  {(["delivery", "pickup"] as const).map(series => {
                    const orders = row[series];
                    const label = series === "delivery" ? "Delivery" : "Pickup";
                    return orders === null
                      ? <span key={series}><span className="sr-only">{label} </span>—</span>
                      : <span key={series} className={s.barColumn} data-series={series} style={{ height: `max(2px, ${orders / chartMax * 100}%)` }}>
                        <i aria-hidden="true" />
                        <span className={s.barValue}><span className="sr-only">{label} </span>{fmt(orders)}</span>
                      </span>;
                  })}
                </span>
                <time dateTime={row.date}>{dateLabel(row.date)}</time>
                <span className={s.dailyRates}><span>MP <strong>{fmtRate(comparison.mp.rate)}</strong></span><span>WH <strong>{fmtRate(comparison.wh.rate)}</strong></span></span>
              </button>;
            })}
          </div>
          <p className={s.caption}>“—” là chưa có số liệu.<span className={s.scrollHint}> Cuộn ngang để xem đủ ngày.</span></p>
        </> : <p className={s.empty} role="status">{loading ? "Đang tải xu hướng…" : "Chưa có dữ liệu trong khoảng ngày này."}</p>}
      </section>
      </DashboardFc>
      <section className={`${s.panel} ${s.areaPanel}`} aria-label="Sản lượng theo khu vực">
        <div className={s.heading}><div><h3>Volume theo khu vực</h3><p>Ngày gần nhất của từng nguồn</p></div></div>
        <table className={s.table}>
          <thead><tr><th scope="col">Khu vực</th><th scope="col">Delivery<small>{delivery ? dateLabel(delivery.date) : "—"}</small></th><th scope="col">Pickup<small>{pickup ? dateLabel(pickup.date) : "—"}</small></th></tr></thead>
          <tbody>{OPERATING_AREAS.map(area => <tr key={area}>
            <th scope="row"><span className={s.areaCode}>{area}</span></th>
            <td>{fmt(delivery?.areas.find(row => row.area === area)?.orders)}</td><td>{fmt(pickup?.areas.find(row => row.area === area)?.orders)}</td>
          </tr>)}</tbody>
          <tfoot><tr><th scope="row">Tổng</th><td>{fmt(delivery?.total)}</td><td>{fmt(pickup?.total)}</td></tr></tfoot>
        </table>
      </section>
    </div>
  </div>;
}
