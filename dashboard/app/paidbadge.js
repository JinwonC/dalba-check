// 유가(PAID) 영상 표시 — 시트 '유/무가 성과 트래킹 (GMV)' D열 기준, 비용은 C열
export const costText = (c) => (c ? `$${Number(c).toLocaleString("en-US", { maximumFractionDigits: 2 })}` : "");
export function PaidBadge({ r }) {
  if (!r || !r.paid) return null;
  return <span className="badge paid" title="유가 영상 (유/무가 성과 트래킹 시트)">유가{r.cost ? ` ${costText(r.cost)}` : ""}</span>;
}
