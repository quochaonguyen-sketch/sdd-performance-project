"use client";
import { useState, type ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import type { compareVolumeFc, HubFc } from "@/lib/dashboard/hub-fc";
import { HUB_SHEET_ID } from "@/lib/dashboard/hub-sheet";
import s from "./dashboard-fc.module.css";

const fmt = (n: number | null | undefined) => n?.toLocaleString("vi-VN") ?? "—";
const percent = new Intl.NumberFormat("vi-VN", { style: "percent", maximumFractionDigits: 1 });
const fmtRate = (rate: number | null) => rate === null ? "—" : percent.format(rate);
const dateLabel = (date: string) => date.split("-").reverse().join("/");
const status = (rate: number | null) => rate === null ? undefined : rate >= 1 ? "met" : "below";
const streams = [
  { key: "mp", label: "MP", formula: "Picked (Pickup Volume)" },
  { key: "wh", label: "WH", formula: "Delivery − Pickup" },
] as const;

export function DashboardFc({ source, selectedDate, onDateChange, getComparison, children }: {
  source?: { data: HubFc | null; error: string | null };
  selectedDate: string;
  onDateChange: (date: string) => void;
  getComparison: (date: string) => ReturnType<typeof compareVolumeFc>;
  children?: ReactNode;
}) {
  const [month, setMonth] = useState({ value: "", date: "" });
  const data = source?.data;
  const dateMonth = selectedDate.slice(0, 7);
  const selectedMonth = month.date === selectedDate && data?.months.includes(month.value)
    ? month.value
    : data?.months.includes(dateMonth) ? dateMonth : data?.months[0] ?? "";
  const rows = data?.rows.filter(r => r.date.startsWith(selectedMonth)) ?? [];
  const forecast = data?.rows.find(row => row.date === selectedDate);
  const current = getComparison(selectedDate);
  const loading = !data && !source?.error;

  return <>
    <section id="fc-overview" className={`${s.panel} ${s.overview}`} aria-labelledby="fc-overview-title" aria-busy={loading}>
      <header className={s.header}>
        <div><h3 id="fc-overview-title">FC so với thực tế</h3><p>Hub HCM · Thực tế / FC cùng ngày</p></div>
        <label className={s.date}>
          <span>Ngày đối chiếu</span>
          <input type="date" value={selectedDate} onChange={event => onDateChange(event.target.value)} />
        </label>
      </header>
      {loading ? <div className={s.loading}>
        <p role="status">Đang tải dự báo FC và sản lượng thực tế…</p>
        <div className={s.summarySkeleton} aria-hidden="true"><i /><i /></div>
      </div> : <div className={s.overviewBody}>
        {source?.error && <p className={s.error} role="status">{source.error}</p>}
        <div className={s.streams}>
          {streams.map(({ key, label, formula }) => {
            const { actual, fc, rate } = current[key];
            return <section key={key} className={s.stream} data-stream={key} aria-label={label}>
              <h4>{label}</h4>
              <p>{formula}</p>
              <strong className={s.rate} data-status={status(rate)}>{fmtRate(rate)}<small> FC</small></strong>
              <dl className={s.values}>
                <div><dt>Thực tế</dt><dd>{fmt(actual)}</dd></div>
                <div><dt>Dự báo FC</dt><dd>{fmt(fc)}</dd></div>
              </dl>
            </section>;
          })}
        </div>
        {forecast?.mismatch && <p className={`${s.note} ${s.warning}`}>FC HCM Total trên sheet lệch tổng MP + WH.</p>}
      </div>}
    </section>

    {children}

    <section className={`${s.panel} ${s.detail}`} aria-labelledby="fc-month-title" aria-busy={loading}>
      <header className={s.header}>
        <h3 id="fc-month-title">FC theo tháng</h3>
        <div className={s.controls}>
          {data && <label>Tháng<select value={selectedMonth} onChange={e => setMonth({ value: e.target.value, date: selectedDate })}>{data.months.map(m => <option key={m} value={m}>{m.slice(5)}/{m.slice(0, 4)}</option>)}</select></label>}
          <a href={`https://docs.google.com/spreadsheets/d/${HUB_SHEET_ID}/edit#range=FC!A1`} target="_blank" rel="noreferrer">Nguồn FC <ArrowUpRight size={14} aria-hidden="true" /></a>
        </div>
      </header>
      {loading ? <div className={s.tableSkeleton} aria-hidden="true"><i /><i /><i /><i /><i /></div> : data && !source?.error ? <>
        <div className={s.tableWrap} role="region" aria-label="FC và thực tế theo tháng" tabIndex={0}>
          <table>
            <caption>FC và thực tế tháng {selectedMonth.slice(5)}/{selectedMonth.slice(0, 4)}</caption>
            <thead><tr>{["Ngày", "MP", "WH"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{rows.map(row => {
              const comparison = getComparison(row.date);
              return <tr key={row.date} data-selected={row.date === selectedDate}>
                <th scope="row"><time dateTime={row.date}>{dateLabel(row.date).slice(0, 5)}</time>{row.mismatch && <small className={s.warning}>Lệch tổng FC</small>}</th>
                {streams.map(({ key }) => {
                  const { actual, fc, rate } = comparison[key];
                  return <td key={key}><strong data-status={status(rate)}>{fmtRate(rate)}</strong><small>{fmt(actual)} / {fmt(fc)}</small></td>;
                })}
              </tr>;
            })}</tbody>
          </table>
        </div>
        <footer className={s.footer}>Các ô hiển thị % FC và số đơn thực tế / dự báo. Dashboard có dữ liệu Volume trong 14 ngày gần nhất.</footer>
      </> : <p className={s.message}>Bảng tháng sẽ hiển thị khi nguồn FC khả dụng.</p>}
    </section>
  </>;
}
