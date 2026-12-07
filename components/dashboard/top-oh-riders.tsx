'use client';
import Link from 'next/link';
import { useEffect,useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { readJsonResponse } from '@/lib/http/json-response';
import type { OhRiderReport,OhRiderSource } from '@/lib/dashboard/oh-riders';
import s from './operations-dashboard.module.css';
import styles from './top-oh-riders.module.css';
const fmt = (n:number)=>n.toLocaleString('vi-VN');
const date = (d:string)=>`${d.slice(8,10)}/${d.slice(5,7)}/${d.slice(0,4)}`;

export function TopOhRiders({refreshKey}:{refreshKey:number}) {
  const [report,setReport] = useState<OhRiderReport|null>(null);
  const [error,setError] = useState('');
  const [loading,setLoading] = useState(true);
  useEffect(()=> {
    let active:AbortController|null=null;
    async function load() {
      active?.abort();const abort = new AbortController();active=abort;setLoading(true);
      try {
        const response = await fetch('/api/dashboard/oh-riders',{cache:'no-store',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(45000)]),headers:refreshKey?{'x-dashboard-refresh':'1'}:undefined});
        const data = await readJsonResponse(response,'Top rider OH');
        if (!response.ok) throw Error(data.error||'Không tải được Top rider OH.');
        if (!abort.signal.aborted) {setReport(data);setError('');}
      } catch(e) {if (!abort.signal.aborted) {setError(e instanceof Error?e.message:'Không tải được Top rider OH.');setReport(null);}}
      finally {if (!abort.signal.aborted) setLoading(false);}
    }
    void load();const timer=setInterval(()=>{if (!document.hidden) void load();},120000);
    return ()=>{active?.abort();clearInterval(timer);};
  },[refreshKey]);
  return <section className={styles.section} aria-label="Top rider OH trong 14 ngày">
    <div className={s.sectionHeading}><div><h3 className={styles.title}>Top rider OH · 14 ngày</h3></div>
      <p>{report?`${date(report.from)} – ${date(report.to)}`:'14 ngày gần nhất, gồm hôm nay'}</p></div>
    <p className={styles.note}>Top 10 rider SDD theo lượt OH cao nhất. Mỗi mã đơn tính một lượt trong ngày; Pickup gộp trùng giữa hai COT. Ngày thiếu dữ liệu không được tính là 0 OH.</p>
    <div className={s.twoColumns}>
      <Ranking title="OH Delivery" href="/onhold" source={report?.delivery} error={error} loading={loading}/>
      <Ranking title="OH Pickup" href="/pickup-onhold-snapshots" source={report?.pickup} error={error} loading={loading} pickup/>
    </div>
  </section>;
}
function Ranking({title,href,source,error,loading,pickup=false}:{title:string;href:string;source?:OhRiderSource;error:string;loading:boolean;pickup?:boolean}) {
  const report=source?.data,problem=error||source?.error;
  return <article className={`${s.panel} ${s.tonedPanel}`} data-tone={pickup?"teal":"blue"}>
    <div className={s.panelHeading}><div><p className={s.eyebrow}>14 NGÀY GẦN NHẤT</p><h3>{title}</h3></div><Link href={href}>Chi tiết <ArrowUpRight size={14}/></Link></div>
    {problem?<p role="status" className={s.error}>{problem}</p>:report?<>
      <p className={styles.coverage}>{report.availableDays}/14 ngày có dữ liệu{pickup?` · ${report.completeDays} ngày đủ 2 COT`:''} · {fmt(report.total)} lượt OH của rider SDD{loading?' · Đang cập nhật…':''}</p>
      {report.rows.length?<div className={styles.scroll}><table className={styles.table}>
        <caption className="sr-only">Top 10 rider {title} trong 14 ngày</caption>
        <thead><tr><th>Hạng</th><th>Rider</th><th>Khu vực</th><th>Lượt OH</th></tr></thead>
        <tbody>{report.rows.map((row,index)=><tr key={row.code}><td>{index+1}</td><th scope="row">{row.name}<small>{row.code} · {row.days} ngày có OH</small></th><td>{row.area}</td><td><strong>{fmt(row.orders)}</strong></td></tr>)}</tbody>
      </table></div>:<p className={s.empty}>{report.availableDays?'Không có lượt OH của rider SDD trong dữ liệu đã ghi nhận.':'Chưa có dữ liệu OH trong kỳ này.'}</p>}
    </>:<p role="status" className={s.empty}>{loading?'Đang tải Top rider OH…':'Chưa có dữ liệu.'}</p>}
  </article>;
}
