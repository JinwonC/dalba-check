"use client";
// 브라우저에서 쓰는 공통 함수
import { getMarket, marketInfo } from "./markets";
export async function api(body) {
  const r = await fetch("/api/data", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, market: getMarket() }) });
  if (r.status === 401) { window.location.href = "/login"; throw new Error("unauthorized"); }
  const d = await r.json().catch(() => ({}));
  if (d.error === "d1_limit") throw new Error("오늘 Cloudflare 무료 쓰기 한도를 다 써서 저장할 수 없습니다 (한국시간 오전 9시에 초기화)");
  if (!r.ok) throw new Error(d.detail ? `${d.error}: ${d.detail}` : (d.error || `HTTP ${r.status}`));
  return d;
}
// 금액: 선택된 마켓의 통화로 표시 (이름은 usd지만 UK면 £)
export const usd = (n) => marketInfo().cur + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const usd0 = (n) => marketInfo().cur + Math.round(Number(n || 0)).toLocaleString("en-US");
export const int = (n) => Math.round(Number(n || 0)).toLocaleString("en-US");
export const tiktokUrl = (username, id) => `https://www.tiktok.com/@${username || "_"}/video/${id}`;
export function addDays(s, n) {
  const d = new Date(s + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
// 검수자 이름 (브라우저에 저장)
export function getReviewer() {
  if (typeof window === "undefined") return "";
  return localStorage.getItem("reviewer") || "";
}
export function setReviewerName(v) { localStorage.setItem("reviewer", v); }
