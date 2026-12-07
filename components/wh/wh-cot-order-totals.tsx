import styles from "./wh-cot-order-totals.module.css";

export function WhCotOrderTotals({ windows }: { windows: { name: string; total: { total: number } }[] }) {
  const cot1 = windows.find(window => window.name === "COT1")?.total.total ?? 0;
  const cot2 = windows.find(window => window.name === "COT2")?.total.total ?? 0;
  return <dl className={styles.totals} aria-label="Tổng đơn bàn giao theo COT">
    {[{ label: "Tổng đơn COT1 + COT2", value: cot1 + cot2, tone: "combined" },
      { label: "Tổng đơn COT1", value: cot1, tone: "cot1" },
      { label: "Tổng đơn COT2", value: cot2, tone: "cot2" }].map(item => <div key={item.tone} data-cot-total={item.tone}>
      <dt>{item.label}</dt><dd>{item.value.toLocaleString("vi-VN")}<small>đơn</small></dd>
    </div>)}
  </dl>;
}
