"use client";
import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import styles from "./role-layout.module.css";

type Section = { label: string; count?: number; active?: boolean } &
  ({ href: string; onClick?: never } | { onClick: () => void; href?: never });

export function RoleLayout({ label, items, children }: {
  label: string; items: Section[]; children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const selected = items.find(item => item.active)?.label;
  const previous = useRef(selected);
  useEffect(() => {
    if (previous.current !== selected && document.activeElement === document.body) {
      panel.current?.focus({ preventScroll: true });
      panel.current?.scrollIntoView({block:"start"});
    }
    previous.current = selected;
  }, [selected]);
  return <div className={styles.layout}>
    <nav aria-label={label} className={styles.rail}>
      {items.map(item => {
        const content = <><span>{item.label}</span>
          {item.count !== undefined && <span className={styles.count} aria-hidden>{item.count}</span>}</>;
        return item.href !== undefined ?
          <Link key={item.label} href={item.href} aria-current={item.active ? "page" : undefined}>{content}</Link> :
          <button key={item.label} type="button" aria-pressed={!!item.active}
            aria-description={item.count === undefined ? undefined : String(item.count)}
            onClick={item.onClick}>{content}</button>;
      })}
    </nav>
    <div ref={panel} tabIndex={-1} role="region" aria-label={selected} className={"stack " + styles.content}>{children}</div>
  </div>;
}
