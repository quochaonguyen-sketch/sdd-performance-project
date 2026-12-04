"use client";

import { useProductUpdates } from "./use-product-updates";
import styles from "./feedback.module.css";

export function ProductUpdateBadge({ href }: { href: string }) {
  const { updates } = useProductUpdates();
  const unread = updates.some(item => !item.read && item.page_path === href);
  return unread ? <small className={styles.tabNew} aria-label="Có cập nhật chưa đọc">NEW</small> : null;
}
