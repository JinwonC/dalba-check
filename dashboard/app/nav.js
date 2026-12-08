"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/review", label: "일일 검수", en: "Daily review" },
  { href: "/retainers", label: "리테이너", en: "Retainers" },
  { href: "/reshoot", label: "재촬영·BAD", en: "Reshoot / BAD" },
  { href: "/", label: "성과", en: "Performance" },
];

export default function Nav() {
  const path = usePathname();
  if (path === "/login") return null;
  async function logout() {
    await fetch("/api/logout", { method: "POST" });
    window.location.href = "/login";
  }
  return (
    <nav className="nav">
      <b className="brand">d'Alba US · TikTok</b>
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} className={path === l.href ? "on" : ""}>
          {l.label} <span className="en">{l.en}</span>
        </Link>
      ))}
      <span className="grow" />
      <button className="ghost" onClick={logout}>로그아웃</button>
    </nav>
  );
}
