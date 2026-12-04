export function parseHubFc(grid: unknown[][]) {
  const clean = (v: unknown) => String(v ?? "").trim();
  const index = grid.findIndex(row => row.some(v => clean(v) === "Date") && row.some(v => clean(v) === "HCM Total"));
  if (index < 0) throw Error("Không tìm thấy tiêu đề bảng FC");
  const headers = grid[index].map(clean);
  for (const key of ["Date", "Day", "HCM MP", "HCM WH", "HCM Total"]) if (!headers.includes(key)) throw Error(`FC thiếu cột ${key}`);
  const seen = new Set<string>();
  const rows = grid.slice(index + 1).filter(row => row.some(v => clean(v))).map(row => {
    const get = (key: string) => clean(row[headers.indexOf(key)]);
    const date = get("Date").replaceAll("/", "-");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date) throw Error(`Ngày FC không hợp lệ: ${get("Date")}`);
    if (seen.has(date)) throw Error(`FC trùng ngày ${date}; chưa tổng hợp`);
    seen.add(date);
    const count = (key: string) => {
      const raw = get(key);
      if (!raw) return null;
      if (!/^\d+$/.test(raw) && !/^\d{1,3}(,\d{3})+$/.test(raw)) throw Error(`FC có ${key} không hợp lệ tại ${date}`);
      const n = Number(raw.replaceAll(",", ""));
      if (!Number.isSafeInteger(n)) throw Error(`FC có số vượt giới hạn tại ${date}`);
      return n;
    };
    const mp = count("HCM MP"), wh = count("HCM WH"), total = count("HCM Total");
    return { date, day: get("Day"), mp, wh, total, mismatch: mp !== null && wh !== null && total !== null && mp + wh !== total };
  }).sort((a,b) => a.date.localeCompare(b.date));
  if (!rows.length) throw Error("Tab FC chưa có dữ liệu");
  return { rows, checkedAt: new Date().toISOString(), months: [...new Set(rows.map(r => r.date.slice(0,7)))] };
}
export type HubFc = ReturnType<typeof parseHubFc>;

export function compareVolumeFc(
  forecast: { mp: number | null; wh: number | null } | undefined,
  delivery: number | null,
  pickup: number | null,
) {
  const compare = (actual: number | null, fc: number | null) => ({
    actual,
    fc,
    rate: actual !== null && fc !== null && fc > 0 ? actual / fc : null,
  });
  const wh = delivery !== null && pickup !== null ? delivery - pickup : null;
  return { mp: compare(pickup, forecast?.mp ?? null), wh: compare(wh, forecast?.wh ?? null) };
}

export type HubInbound = {
  date: string;
  totals: Record<string, number | null>;
  inboundByDate?: Record<string, number | null>;
};

export function compareHubInbound(
  forecast: { date: string; total: number | null },
  hub: HubInbound | null | undefined,
  today: string,
) {
  const inbound = hub?.date === forecast.date ? hub.totals.lm_hub_inbounded_order_qty_eod : hub?.inboundByDate?.[forecast.date];
  const actual = forecast.date <= today ? inbound ?? null : null;
  const delta = forecast.total !== null && actual !== null ? actual - forecast.total : null;
  return {
    actual,
    delta,
    ratio: delta !== null && forecast.total !== null && forecast.total > 0 ? delta / forecast.total : null,
    partial: actual !== null && forecast.date === today,
  };
}
