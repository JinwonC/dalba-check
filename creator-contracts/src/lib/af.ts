// Upload log (유/무가 성과 트래킹) → marketing-cost rows on the company board.
// Shared by the server page/actions and the client board, so nothing server-only here.

export type Upload = {
  k: string; // stable id: the video id when the link has one
  h: string; // handle
  r: string; // 회차
  c: number | null; // cost per video, USD
  paid: boolean;
  m: string; // 담당자
  p: string; // 제품
  d: string; // YYYY-MM-DD
  l: string; // link ("" when missing or not https)
};

export type BoardRow = { name: string; date: string; channel: string; payee: string; amount: number; note: string; group: string; keys: string[] };
export type Similar = { row: number; date: string; name: string; amount: string; note: string };
export type Requested = Record<string, { row: number; at: string; by: string }>;

export const CHANNELS = ["미국 공통비용_US", "틱톡샵(미국)_US"];
export const GROUPS = ["기타 스킨케어", "선크림", "크림", "미스트", "에센스", "화장품세트", "기타 선케어", "기타 마스크/팩", "기타 클렌징"];
export const MAX_ROWS = 60;
export const REQUESTED_KEY = "af/requested.json";

export function normalize(rows: string[][]): Upload[] {
  const out: Upload[] = [];
  for (const r of rows) {
    if (!r || !String(r[0] || "").trim()) continue;
    const m = /^\s*(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(String(r[6] || ""));
    if (!m) continue;
    const cost = parseFloat(String(r[2] || "").replace(/[$,\s]/g, ""));
    const link = String(r[7] || "").trim();
    const id = link.split("?")[0].replace(/\/+$/, "").split("/").pop() || "";
    const h = String(r[0]).trim().toLowerCase().replace(/^@/, "");
    const d = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
    out.push({
      k: (/^\d{8,}$/.test(id) ? id : [h, d, r[5] || "", out.length].join("_")).replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 160),
      h,
      r: String(r[1] || "").trim(),
      c: Number.isFinite(cost) ? cost : null,
      paid: String(r[3] || "").trim().toUpperCase() !== "NON_PAID",
      m: String(r[4] || "").trim() || "미기재",
      p: String(r[5] || "").trim() || "미기재",
      d,
      l: /^https:\/\//.test(link) ? link : "",
    });
  }
  return out;
}

export const productGroup = (p: string) => (/선크림/.test(p) ? "선크림" : /미스트/.test(p) ? "미스트" : /크림/.test(p) && !/아이크림|클렌저/.test(p) ? "크림" : "기타 스킨케어");

/** One board row per 담당자 + creator + upload day + product; the amount is the sum of those videos. */
export function toBoardRows(picked: Upload[]): BoardRow[] {
  const g = new Map<string, BoardRow & { n: number; p: string }>();
  for (const u of picked) {
    const key = [u.m, u.h, u.d, u.p].join("|");
    const row = g.get(key) ?? { name: u.m === "미기재" ? "" : u.m, date: u.d, channel: CHANNELS[0], payee: u.h, amount: 0, note: "", group: productGroup(u.p), keys: [], n: 0, p: u.p };
    row.amount += u.c || 0;
    row.n += 1;
    row.keys.push(u.k);
    g.set(key, row);
  }
  return [...g.values()]
    .sort((a, b) => a.date.localeCompare(b.date) || a.payee.localeCompare(b.payee))
    .map(({ n, p, ...row }) => ({ ...row, amount: Math.round(row.amount * 100) / 100, note: `${Number(row.date.slice(5, 7))}월 컨텐츠 비용 - ${row.payee} ${p} 영상 ${n}건` }));
}

export const usd = (n: number | null) => (n == null ? "–" : "$" + n.toLocaleString("en-US", { maximumFractionDigits: n % 1 ? 2 : 0 }));
