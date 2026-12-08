"use client";
// 브라우저에서 쓰는 공통 함수
export async function api(body) {
  const r = await fetch("/api/data", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(body) });
  if (r.status === 401) { window.location.href = "/login"; throw new Error("unauthorized"); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}
export const usd = (n) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
