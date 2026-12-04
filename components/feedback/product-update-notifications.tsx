"use client";

import Link from "next/link";
import { useState } from "react";
import { Bell, X } from "lucide-react";
import { useProductUpdates } from "./use-product-updates";
import styles from "./feedback.module.css";

export function ProductUpdateNotifications() {
  const { updates, feedbackNotifications, error } = useProductUpdates();
  const [dismissed, setDismissed] = useState<string[]>([]);
  const pending = updates.filter(item => !item.read && !dismissed.includes(item.id));
  const latest = pending[0];
  const privateCount = feedbackNotifications.filter(item => !item.read).length;
  const count = updates.filter(item => !item.read).length + privateCount;
  const label = error ? "Không tải được thông báo cập nhật. Mở để thử lại." : `Cập nhật hệ thống${count ? `: ${count} thông báo chưa đọc` : ""}`;
  return <><Link href={privateCount ? "/feedback#feedback-notifications" : "/feedback#updates"} className={styles.bell} title={label} aria-label={label}>
    <Bell size={18} aria-hidden="true" />
    {count > 0 ? <span className={styles.count} aria-hidden="true">{count}</span> : error ? <span aria-hidden="true">!</span> : null}
  </Link>
    {latest ? <aside className={styles.updateNotice} role="status" aria-live="polite" aria-label="Cập nhật hệ thống mới">
      <button type="button" className={styles.dismissUpdate} aria-label="Đóng thông báo cập nhật" onClick={() => setDismissed(current => [...current, ...pending.map(item => item.id)])}><X size={18} aria-hidden="true" /></button>
      <small>CẬP NHẬT MỚI {pending.length > 1 ? `· ${pending.length} thông báo` : ""}</small>
      <strong>{latest.title}</strong><p>{latest.content}</p>
      <Link href="/feedback#updates" onClick={() => setDismissed(current => [...current, ...pending.map(item => item.id)])}>Xem chi tiết cập nhật</Link>
    </aside> : null}
  </>;
}
