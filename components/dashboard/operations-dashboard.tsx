"use client";

import Link from "next/link";
import { readJsonResponse } from "@/lib/http/json-response";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Activity, ArrowDown, ArrowUpRight, Building2, CalendarDays, ChartColumnIncreasing, Clock3, Gauge, Layers3, MapPinned, PackageCheck, RefreshCcw, Truck, Users } from "lucide-react";
import type { PickupRider } from "@/lib/pickup/realtime";
import { OPERATING_AREAS, normalizeOperatingArea } from "@/lib/locations/operating-areas";
import { completionRate, type OperationsOverview } from "@/lib/dashboard/operations-overview";
import { riderCotLabel } from "@/components/lmhub-inventory/pickup-inventory-model";
import { useReportInitialDataLoading } from "@/components/layout/app-loading-store";
import { SpotlightSheen, useDashboardSpotlight } from "./dashboard-spotlight";
import spotlight from "./dashboard-spotlight.module.css";
import s from "./operations-dashboard.module.css";
import m from "./dashboard-modules.module.css";
import { TopOhRiders } from "./top-oh-riders";
import { DashboardVolume } from "./dashboard-volume";
import { DashboardHubSheet, useHubSheet } from "./dashboard-hub-sheet";
import { DashboardFc } from "./dashboard-fc";
import { DashboardReportButton } from "./dashboard-report-button";
import type { DashboardVolumeData } from "@/lib/dashboard/volume-overview";
import type { RiderNoOrdersReport } from "@/lib/dashboard/rider-no-orders";

type PickupLive = { riders: PickupRider[]; riderSnapshotAt: string | null; snapshotAt: string | null; riderStale?: boolean };
type PickupBacklog = { rows: { area: string; zone: string; cot: string; orders: number }[]; snapshotAt: string | null };
type Source<T> = { data: T | null; error: string | null; loading?: boolean };
export type DashboardOverviewData = {
  operations: Source<OperationsOverview>;
  pickup: Source<PickupLive>; pickupBacklog: Source<PickupBacklog>; volume: Source<DashboardVolumeData>;
  noOrders: Source<RiderNoOrdersReport>;
};
const empty: DashboardOverviewData = { operations: { data: null, error: null }, pickup: { data: null, error: null }, pickupBacklog: { data: null, error: null }, volume: { data: null, error: null }, noOrders: { data: null, error: null } };
const fmt = (n: number | null | undefined) => n == null ? "—" : n.toLocaleString("vi-VN");
const pct = (n: number | null | undefined) => n == null ? "—" : `${n.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;
const dayLabel = (date: string) => `${date.slice(8,10)}/${date.slice(5,7)}`;
const stamp = (date: string | null | undefined) => date && Number.isFinite(Date.parse(date)) ? new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(date)) : "Chưa có dữ liệu";

export function OperationsDashboard() {
  const [data, setData] = useState<DashboardOverviewData>(empty);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [updated, setUpdated] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const request = useRef(0);
  const inFlight = useRef(false);
  const sourceCache = useRef(new Map<string, { value: unknown; expiresAt: number; url: string }>());
  const root = useRef<HTMLDivElement>(null);
  useReportInitialDataLoading("dashboard", loading && !updated);
  const load = useCallback(async (force = true) => {
    if (!force && inFlight.current) return;
    controller.current?.abort();
    const abort = new AbortController(); controller.current = abort;
    const id = ++request.current;
    inFlight.current = true;
    setLoading(true);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
    async function source<K extends keyof DashboardOverviewData>(key: K, url: string, ttl: number) {
      const publish = (result: DashboardOverviewData[K]) => {
        if (id !== request.current || abort.signal.aborted) return;
        setData(previous => ({ ...previous, [key]: { ...result, loading: false } }));
      };
      const cached = sourceCache.current.get(key);
      const requestKey = `${today}:${url}`;
      if (!force && cached && cached.url === requestKey && cached.expiresAt > Date.now()) {
        publish({ data: cached.value, error: null } as DashboardOverviewData[K]);
        return;
      }
      setData(previous => ({ ...previous, [key]: { ...previous[key], loading: true } }));
      try {
        const res = await fetch(url, { cache: "no-store", headers: force ? { "x-dashboard-refresh": "1" } : undefined, signal: AbortSignal.any([abort.signal, AbortSignal.timeout(45_000)]) });
        const payload = await readJsonResponse(res, "Dữ liệu Dashboard");
        if (!res.ok || payload.success === false) throw new Error(payload.error || "Không tải được dữ liệu");
        if (id !== request.current || abort.signal.aborted) return;
        // Keep only this mounted dashboard's sources; never persist user data.
        const partialFailure = payload.live?.error || payload.backlog?.error || payload.delivery?.error || payload.pickup?.error;
        if (!partialFailure) sourceCache.current.set(key, { value: payload, expiresAt: Math.min(Date.now() + ttl, Number(res.headers.get("X-Cache-Expires")) || Infinity), url: requestKey });
        publish({ data: payload, error: null } as DashboardOverviewData[K]);
      } catch (error) {
        if (id !== request.current || abort.signal.aborted) return;
        sourceCache.current.delete(key);
        setData(previous => ({ ...previous, [key]: { ...previous[key], loading: false, error: error instanceof Error ? error.message : "Không tải được dữ liệu" } }));
      }
    }
    // Remove expired payloads before starting the next refresh.
    for (const [key, entry] of sourceCache.current) {
      if (entry.expiresAt <= Date.now()) sourceCache.current.delete(key);
    }
    await Promise.all([
      source("operations", "/api/dashboard/operations", 30_000),
      source("pickup", "/api/pickup-realtime", 30_000),
      source("pickupBacklog", "/api/pickup-inventory?view=zone-board&p_status=Assigned", 30_000),
      source("volume", "/api/dashboard/volume", 300_000),
      source("noOrders", "/api/dashboard/rider-no-orders", 60_000),
    ]);
    if (id !== request.current || abort.signal.aborted) return;
    inFlight.current = false;
    setUpdated(new Date().toISOString()); setLoading(false);
  }, []);
  useEffect(() => {
    const initial = setTimeout(() => void load(false), 0);
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(false); }, 120_000);
    return () => { clearTimeout(initial); clearInterval(timer); controller.current?.abort(); };
  }, [load]);
  useDashboardSpotlight(root, { ready: !loading, version: updated ? Date.parse(updated) : 0, scope: "operations-overview" });
  return <div ref={root} className={spotlight.root}><DashboardOverviewContent data={data} loading={loading} updated={updated} refreshKey={refreshKey} onRefresh={() => { setRefreshKey(value => value + 1); void load(); }} /></div>;
}

const dashboardModules = {
  hub: { number: "01", label: "Hub", title: "Tình hình Hub", sub: "Sức khỏe vận hành, nhân sự và tình hình tại trạm", icon: Building2, tone: "cyan" },
  kpi: { number: "02", label: "KPI", title: "Chỉ số điều hành", sub: "Nắm nhanh tỷ lệ hoàn thành và lượng đơn tồn", icon: Gauge, tone: "blue" },
  volume: { number: "03", label: "Sản lượng & FC", title: "Sản lượng & FC", sub: "Sản lượng giao nhận KV1–KV5 và FC HCM theo ngày", icon: ChartColumnIncreasing, tone: "purple" },
  oh: { number: "04", label: "Phân tích OH", title: "Phân tích OH · 14 ngày", sub: "Top rider OH Delivery và OH Pickup trong 14 ngày gần nhất", icon: Activity, tone: "teal" },
  backlog: { number: "05", label: "Tồn kho", title: "Kiểm soát tồn kho", sub: "Hai nguồn tồn độc lập · không cộng với đơn đang giao/đang lấy", icon: Layers3, tone: "amber" },
  area: { number: "06", label: "Khu vực", title: "So sánh khu vực", sub: "Đối chiếu hiệu suất và tồn kho của 5 khu vực", icon: MapPinned, tone: "blue" },
  riders: { number: "07", label: "Rider", title: "Theo dõi Rider", sub: "Nhận diện rider Active nhiều ngày không phát sinh đơn", icon: Users, tone: "rose" },
} as const;
type DashboardModule = keyof typeof dashboardModules;

function DashboardModuleSection({ module, children }: { module: DashboardModule; children: ReactNode }) {
  const { number, title, sub, icon: Icon, tone } = dashboardModules[module];
  return <section id={`dashboard-${module}`} className={m.module} data-module-tone={tone} aria-labelledby={`dashboard-${module}-title`}>
    <header className={m.moduleHeader}>
      <span className={m.moduleIcon}><Icon size={21} aria-hidden="true" /></span>
      <div className={m.moduleCopy}><h2 id={`dashboard-${module}-title`}>{title}</h2><p>{sub}</p></div>
      <span className={m.moduleNumber} aria-label={`Module ${number}`}>{number}</span>
    </header>
    <div className={m.moduleBody}>{children}</div>
  </section>;
}

export function DashboardOverviewContent({ data, loading, updated, onRefresh, refreshKey = 0 }: { refreshKey?: number; data: DashboardOverviewData; loading: boolean; updated: string | null; onRefresh: () => void }) {
  const hub = useHubSheet(refreshKey);
  const live = data.operations.data?.live.data;
  const delivery = data.operations.data?.backlog.data;
  const pickupSource = data.pickup.data;
  const pickup = useMemo(() => {
    if (!pickupSource?.riderSnapshotAt) return null;
    const riders = pickupSource.riders.filter(r => normalizeOperatingArea(r.area));
    const covered = riders.filter(r => r.metrics !== null);
    return { assigned: covered.reduce((n,r) => n + r.metrics!.assigned, 0), picked: covered.reduce((n,r) => n + r.metrics!.picked, 0), onhold: covered.reduce((n,r) => n + r.metrics!.onhold, 0), covered: covered.length, missing: riders.length - covered.length, riders };
  }, [pickupSource]);
  const pickupBacklog = useMemo(() => {
    if (!data.pickupBacklog.data?.snapshotAt) return null;
    const rows = data.pickupBacklog.data.rows.filter(r => normalizeOperatingArea(r.area) && Number.isFinite(Number(r.orders)) && Number(r.orders) > 0);
    const zones = new Map<string, { area: string; label: string; orders: number }>();
    let cot1 = 0, cot2 = 0;
    rows.forEach(r => {
      const orders = Number(r.orders), area = normalizeOperatingArea(r.area)!;
      if (riderCotLabel(r.cot) === "COT2") cot2 += orders; else cot1 += orders;
      const key = `${area}:${r.zone}`;
      const zone = zones.get(key) ?? { area, label: r.zone || "Chưa có zone", orders: 0 }; zone.orders += orders; zones.set(key, zone);
    });
    return { total: cot1 + cot2, cot1, cot2, rows, top: [...zones.values()].sort((a,b) => b.orders - a.orders).slice(0,5) };
  }, [data.pickupBacklog.data]);
  const liveRate = live ? completionRate(live.delivered, live.assigned) : null;
  const pickupRate = pickup ? completionRate(pickup.picked, pickup.assigned) : null;
  const liveError = data.operations.error ?? data.operations.data?.live.error;
  const deliveryError = data.operations.error ?? data.operations.data?.backlog.error;
  const issues = [liveError && "Live Dashboard", data.pickup.error && "Live Pickup", data.pickupBacklog.error && "Pickup Backlog", deliveryError && "Delivery Backlog", data.volume.error && "Volume"].filter(Boolean);
  return <div className={s.dashboard}>
    <header className={`ops-page-header ${s.header}`}>
      <div><p className={m.pageEyebrow}>SDD OPERATIONS · KV1–KV5</p><h1>Tổng quan vận hành</h1><p className={m.pageDescription}>Theo dõi từng mảng vận hành trong một không gian.</p></div>
      <div className={`ops-page-actions ${s.headerActions}`}><span><Clock3 size={14} />{updated ? `Đã kiểm tra ${stamp(updated)}` : "Đang tổng hợp dữ liệu"}</span><button type="button" onClick={onRefresh} disabled={loading}><RefreshCcw size={15} className={loading ? s.spinning : ""} />{loading ? "Đang tải" : "Làm mới"}</button></div>
    </header>
    <nav className={m.moduleNav} aria-label="Đi đến module Dashboard">
      {(Object.entries(dashboardModules) as [DashboardModule, typeof dashboardModules[DashboardModule]][]).map(([key, item]) => <a key={key} href={`#dashboard-${key}`} data-module-tone={item.tone}><item.icon size={16} aria-hidden="true" /><span>{item.label}</span><ArrowDown size={12} aria-hidden="true" /></a>)}
    </nav>
    <div className={s.scope}><span><i/> KV1–KV5</span><span>Snapshot mới nhất của từng nguồn</span><span>Realtime mỗi phút · Phân tích cache 2–5 phút · UTC+7</span></div>
    {!!issues.length && <div className={s.notice} role="status">Chưa tải được: {issues.join(", ")}. Các phần còn lại vẫn hiển thị dữ liệu đã tải.<button type="button" disabled={loading} onClick={onRefresh}>Thử lại</button></div>}

    <DashboardReportButton />
    <DashboardModuleSection module="hub"><DashboardHubSheet source={hub} /></DashboardModuleSection>
    <DashboardModuleSection module="kpi">
    <section className={s.kpis} aria-label="Chỉ số điều hành">
      <Kpi label="Hoàn thành giao hàng" value={pct(liveRate)} detail={`${fmt(live?.delivered)} / ${fmt(live?.assigned)} đơn gán`} href="/realtime-dashboard" icon={<Truck size={19}/>} tone="blue" />
      <Kpi label="Hoàn thành lấy hàng" value={pct(pickupRate)} detail={`${fmt(pickup?.picked)} / ${fmt(pickup?.assigned)} đơn gán`} href="/pickup-realtime" icon={<PackageCheck size={19}/>} tone="teal" />
      <Kpi label="Tồn lấy hàng" value={fmt(pickupBacklog?.total)} detail="Đơn Assigned chờ lấy · snapshot tồn" href="/lmhub-inventory" icon={<Layers3 size={19}/>} tone="purple" />
      <Kpi label="Tồn giao hàng" value={fmt(delivery?.total)} detail="Đơn đang tồn giao · snapshot tồn" href="/inventory-delivery" icon={<Truck size={19}/>} tone="amber" />
    </section>

    </DashboardModuleSection>
    <DashboardModuleSection module="volume">
    <div id="volume-overview" className={s.volumeSection}>
      <DashboardVolume source={data.volume} loading={data.volume.loading ?? loading}>
        <DashboardFc
          source={hub.error ? { data: null, error: "Chưa cập nhật được nguồn FC. Thử làm mới Dashboard." } : hub.data?.fc}
          hub={hub.error ? null : hub.data}
        />
      </DashboardVolume>
    </div>
    </DashboardModuleSection>

    <DashboardModuleSection module="oh"><TopOhRiders refreshKey={refreshKey} /></DashboardModuleSection>
    <DashboardModuleSection module="backlog">
    <div className={s.twoColumns}>
      <Panel tone="purple" title="Tồn lấy hàng · Pickup" eyebrow="ASSIGNED · CHỜ LẤY" href="/lmhub-inventory" icon={<Layers3 size={17}/>}>
        <SourceStatus error={data.pickupBacklog.error} at={data.pickupBacklog.data?.snapshotAt} loading={data.pickupBacklog.loading ?? loading}/>
        <Metrics items={[["Tổng tồn",pickupBacklog?.total],["COT 1",pickupBacklog?.cot1],["COT 2",pickupBacklog?.cot2]]}/>
        <h3 className={s.listTitle}>Zone có nhiều tồn nhất</h3>
        <Ranking rows={pickupBacklog?.top ?? []} ready={!!pickupBacklog} empty="Chưa ghi nhận tồn pickup"/>
      </Panel>
      <Panel tone="amber" title="Tồn giao hàng · Delivery" eyebrow="TỒN GIAO HÀNG" href="/inventory-delivery" icon={<Truck size={17}/>}>
        <SourceStatus error={deliveryError} at={data.operations.data?.backlog.snapshotAt} loading={data.operations.loading ?? loading}/>
        <Metrics items={[["Tổng tồn",delivery?.total],["COT 1",delivery?.cot1],["COT 2",delivery?.cot2]]}/>
        {!!delivery?.unknownCot && <p className={s.caption}>{fmt(delivery.unknownCot)} đơn chưa xác định COT.</p>}
        <h3 className={s.listTitle}>Phường có nhiều tồn nhất</h3>
        <Ranking rows={delivery?.topWards.map(r => ({ area:r.area,label:`${r.ward} · ${r.district}`,orders:r.orders })) ?? []} ready={!!delivery} empty="Chưa ghi nhận tồn delivery"/>
      </Panel>
    </div>

    </DashboardModuleSection>
    <DashboardModuleSection module="area">
    <section className={s.panel} aria-label="Tổng hợp theo khu vực"><div className={s.tableWrap}><table className={s.areaTable}><thead><tr><th>Khu vực</th><th>Delivery live<small>Đã giao / gán</small></th><th>Pickup live<small>Đã lấy / gán theo rider</small></th><th>Delivery rate<small>Snapshot giao</small></th><th>Pickup rate<small>Snapshot lấy</small></th><th>Pickup backlog</th><th>Delivery backlog</th></tr></thead><tbody>{OPERATING_AREAS.map(area => {
      const d = live?.areas.find(r=>r.area===area);
      const pickupRiders = pickup?.riders.filter(r=>r.area===area && r.metrics) ?? [];
      const p = pickupRiders.length ? pickupRiders.reduce((a,r)=>({assigned:a.assigned+r.metrics!.assigned,picked:a.picked+r.metrics!.picked}),{assigned:0,picked:0}) : null;
      const pb = pickupBacklog ? pickupBacklog.rows.filter(r=>normalizeOperatingArea(r.area)===area).reduce((n,r)=>n+Number(r.orders),0) : null;
      const db = delivery?.areas.find(r=>r.area===area)?.orders;
      return <tr key={area}><th><span className={s.areaBadge}>{area}</span></th><td>{d ? `${fmt(d.delivered)} / ${fmt(d.assigned)}` : "—"}</td><td>{p ? `${fmt(p.picked)} / ${fmt(p.assigned)}` : "—"}</td><td><Rate value={d ? completionRate(d.delivered,d.assigned):null} tone="blue"/></td><td><Rate value={p ? completionRate(p.picked,p.assigned):null} tone="teal"/></td><td>{fmt(pb)}</td><td>{fmt(db)}</td></tr>;
    })}</tbody></table></div></section>
    </DashboardModuleSection>
    <DashboardModuleSection module="riders">
      <RiderNoOrders source={data.noOrders} loading={data.noOrders.loading ?? loading} />
    </DashboardModuleSection>
    <details className={m.sourceDirectory}><summary>Mở các trang dữ liệu nguồn</summary>
    <nav className={s.sourceNav} aria-label="Các trang dữ liệu nguồn">{[["Hub Overview","#hub-overview"],["Volume & FC","#volume-overview"],["Onhold Analytics","/onhold"],["Live Dashboard","/realtime-dashboard"],["Rider Performance","/performance"],["Live Pickup","/pickup-realtime"],["Pickup Backlog","/lmhub-inventory"],["Delivery Backlog","/inventory-delivery"],["Rider 0 đơn","#rider-no-orders"]].map(([label,href]) => href.startsWith("#") ? <a key={href} href={href}>{label}<ArrowUpRight size={13}/></a> : <Link key={href} href={href}>{label}<ArrowUpRight size={13}/></Link>)}</nav>
    </details>
  </div>;
}

function RiderNoOrders({ source, loading }: { source: Source<RiderNoOrdersReport>; loading: boolean }) {
  const report = source.error ? null : source.data;
  const dateLabel = (date: string) => `${dayLabel(date)}/${date.slice(0, 4)}`;
  const longest = Math.max(1, ...(report?.rows.map(row => row.days) ?? []));

  return (
    <section id="rider-no-orders" className={`${s.panel} ${s.noOrdersPanel}`} aria-labelledby="rider-no-orders-title">
      <header className={s.noOrdersHeading}>
        <div>
          <h2 id="rider-no-orders-title">Rider không phát sinh đơn</h2>
          <p>Top 10 rider Active có từ 2 ngày liên tiếp với 0 đơn giao và 0 đơn lấy.</p>
        </div>
        {report?.asOf && (
          <p className={s.noOrdersPeriod}>
            <CalendarDays size={15} aria-hidden="true" />
            <span className="sr-only">Kỳ theo dõi</span>
            <time dateTime={report.windowStart}>{dateLabel(report.windowStart)}</time>
            <span>–</span>
            <time dateTime={report.asOf}>{dateLabel(report.asOf)}</time>
          </p>
        )}
      </header>
      {source.error ? <p className={s.error} role="status">{source.error}</p> : report?.asOf ? (
        report.rows.length > 0 ? (
          <div className={s.noOrdersFrame}>
            <table className={s.noOrdersTable} aria-labelledby="rider-no-orders-title">
              <thead><tr><th scope="col">Hạng</th><th scope="col">Rider</th><th scope="col">Khu vực</th><th scope="col">Chuỗi 0 đơn</th></tr></thead>
              <tbody>
                {report.rows.map((row, index) => (
                  <tr key={row.riderCode}>
                    <td>{index + 1}</td>
                    <th scope="row">{row.riderName}{row.riderName !== row.riderCode && <small>{row.riderCode}</small>}</th>
                    <td><div className={s.noOrdersArea}><span>{row.area}</span>{row.cot && <small>{riderCotLabel(row.cot)}</small>}</div></td>
                    <td>
                      <div className={s.noOrdersStreak}>
                        <span className={s.noOrdersTrack} aria-hidden="true"><span style={{ width: `${row.days / longest * 100}%` }} /></span>
                        <div>
                          <strong>{row.since === report.windowStart ? "≥" : ""}{row.days} ngày</strong>
                          <small>Từ <time dateTime={row.since}>{dayLabel(row.since)}</time></small>
                        </div>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className={s.empty} role="status">Chưa ghi nhận rider có từ 2 ngày liên tiếp không phát sinh đơn.</p>
      ) : <p className={s.empty} role="status">{loading ? "Đang tải bảng xếp hạng…" : "Chưa có ngày đủ dữ liệu giao và lấy hàng trong 30 ngày qua."}</p>}
    </section>
  );
}

function Kpi({label,value,detail,href,icon,tone}:{label:string;value:string;detail:string;href:string;icon:ReactNode;tone:string}) { return <Link className={s.kpi} href={href} data-tone={tone} data-dashboard-spotlight={label} data-spotlight-value={value}><div><span>{label}</span>{icon}</div><strong>{value}</strong><p>{detail}</p><ArrowUpRight className={s.kpiArrow} size={15}/><SpotlightSheen/></Link>; }
function Panel({title,eyebrow,href,icon,children,tone}:{title:string;eyebrow:string;href:string;icon?:ReactNode;children:ReactNode;tone:string}) { return <section className={`${s.panel} ${s.tonedPanel}`} data-tone={tone}><div className={s.panelHeading}><div><p className={s.eyebrow}>{eyebrow}</p><h3>{icon}{title}</h3></div><Link href={href} aria-label={`Xem chi tiết ${title}`}>Chi tiết<ArrowUpRight size={14}/></Link></div>{children}</section>; }
function SourceStatus({at,error,loading,stale}:{at?:string|null;error?:string|null;loading:boolean;stale?:boolean}) { return <p className={error || stale ? s.error : s.sourceStatus}>{error ? "Không tải được nguồn này. Thử làm mới." : `${loading && !at ? "Đang tải…" : `Snapshot ${stamp(at)}`}${stale ? " · Dữ liệu rider chưa mới" : ""}`}</p>; }
function Metrics({items}:{items:[string,number|null|undefined][]}) { return <dl className={s.metrics}>{items.map(([label,n])=><div key={label}><dt>{label}</dt><dd>{fmt(n)}</dd></div>)}</dl>; }
function Ranking({rows,ready,empty}:{rows:{area:string;label:string;orders:number}[];ready:boolean;empty:string}) {const max=Math.max(...rows.map(r=>r.orders),1);return <div className={s.ranking}>{rows.map((r,index)=><div key={`${r.area}:${r.label}`}><span className={s.rankIndex}>{index+1}</span><div><span>{r.label}<small>{r.area}</small></span><div className={s.rankTrack}><i style={{width:`${r.orders/max*100}%`}}/></div></div><strong>{fmt(r.orders)}</strong></div>)}{!rows.length&&<p className={s.empty}>{ready?empty:"Chưa có dữ liệu nguồn"}</p>}</div>; }
function Rate({value,tone}:{value:number|null;tone:string}) {return <div className={s.rate} data-tone={tone}><span>{pct(value)}</span><i><b style={{width:`${Math.min(100,Math.max(0,value??0))}%`}}/></i></div>; }
