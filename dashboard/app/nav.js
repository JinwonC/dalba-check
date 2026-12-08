"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { MARKETS, getMarket, switchMarket } from "../lib/markets";

const I = {
  review: <path d="M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />,
  retainer: <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8v6M22 11h-6" />,
  reshoot: <path d="M23 7l-7 5 7 5V7zM14 5H3a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z" />,
  bad: <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01" />,
  star: <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />,
  perf: <path d="M18 20V10M12 20V4M6 20v-6" />,
};
const Icon = ({ k }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{I[k]}</svg>
);

export const LINKS = [
  { href: "/review", label: "일일 검수", en: "Review", icon: "review", group: "검수" },
  { href: "/retainers", label: "리테이너", en: "Retainer", icon: "retainer", group: "검수" },
  { href: "/reshoot", label: "재촬영", en: "Reshoot", icon: "reshoot", group: "검수" },
  { href: "/bad", label: "BAD", en: "Bad", icon: "bad", group: "검수" },
  { href: "/creators", label: "크리에이터 평가", en: "Creators", icon: "star", group: "검수" },
  { href: "/", label: "영상 성과", en: "Videos", icon: "perf", group: "성과" },
];

export default function Shell({ children }) {
  const path = usePathname();
  // 선택된 마켓은 브라우저에 저장돼 있어서, 읽은 뒤에 화면을 그린다 (그 전에는 데이터 요청을 하지 않음)
  const [market, setMarket] = useState(null);
  useEffect(() => { setMarket(getMarket()); }, []);
  if (path === "/login") return children;
  const mk = MARKETS.find((m) => m.code === market) || MARKETS[0];
  const cur = LINKS.find((l) => l.href === path);
  async function logout() {
    await fetch("/api/logout", { method: "POST" });
    window.location.href = "/login";
  }
  let lastGroup = "";
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><span className="dot">d</span> 콘텐츠 데이터 <span className="muted small">dalruva</span></div>
        {LINKS.map((l) => {
          const head = l.group !== lastGroup ? <div className="section">{l.group}</div> : null;
          lastGroup = l.group;
          return (
            <div key={l.href}>
              {head}
              <Link href={l.href} className={path === l.href ? "on" : ""}>
                <Icon k={l.icon} /> {l.label} <span className="en">{l.en}</span>
              </Link>
            </div>
          );
        })}
        <div className="foot">
          <label className="market">
            <span>마켓 (국가)</span>
            <select value={mk.code} onChange={(e) => switchMarket(e.target.value)}>
              {MARKETS.map((m) => <option key={m.code} value={m.code}>{m.flag} {m.name} ({m.code})</option>)}
            </select>
          </label>
          <div className="store">{mk.store}<small>TikTok Shop · {mk.tz}</small></div>
          <button className="ghost" style={{ width: "100%", marginTop: 8 }} onClick={logout}>로그아웃</button>
        </div>
      </aside>
      <div className="main">
        <div className="topbar">Dashboard <span>›</span> <b>{cur ? cur.label : ""}</b></div>
        {market ? children : null}
      </div>
    </div>
  );
}
