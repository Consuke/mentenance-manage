"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export function BackIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#333333" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}

export function BackLink({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} aria-label="戻る" className="icon-btn">
      <BackIcon />
    </Link>
  );
}

/** 戻る＋タイトルだけのヘッダー */
export function SimpleHeader({ title, back = "/" }: { title: string; back?: string }) {
  return (
    <div className="topbar topbar-left">
      <BackLink href={back} />
      <h1>{title}</h1>
    </div>
  );
}

const NAV = [
  { href: "/", label: "ホーム" },
  { href: "/shopping/", label: "買い物" },
  { href: "/history/", label: "履歴" },
  { href: "/members/", label: "メンバー" },
  { href: "/settings/", label: "設定" },
];

export function BottomNav() {
  const path = usePathname() ?? "/";
  const norm = path.endsWith("/") ? path : `${path}/`;
  return (
    <nav className="bottom-nav">
      {NAV.map((n) => (
        <Link key={n.href} href={n.href} className={norm === n.href ? "active" : ""}>
          {n.label}
        </Link>
      ))}
    </nav>
  );
}

export function Avatar({ name, image, alt }: { name: string; image?: string | null; alt?: boolean }) {
  return (
    <span aria-hidden="true" className={`avatar${alt ? " alt" : ""}`}>
      {image ? <img src={image} alt="" referrerPolicy="no-referrer" /> : (name || "?").slice(0, 1).toUpperCase()}
    </span>
  );
}

export function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={htmlFor} className="label">
        {label}
      </label>
      {children}
    </div>
  );
}
