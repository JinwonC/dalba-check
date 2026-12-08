// 유가(PAID) 영상 표시 — 시트 '유/무가 성과 트래킹 (GMV)' D열 기준, 비용은 C열
import { marketInfo } from "../lib/markets";
export const costText = (c) => (c ? `${marketInfo().cur}${Number(c).toLocaleString("en-US", { maximumFractionDigits: 2 })}` : "");
// 유/무가 필터: "" 전체, "paid" 유가만, "free" 무가만
export const matchPaid = (f, r) => !f || (f === "paid" ? !!r.paid : !r.paid);
export function PaidFilter({ value, onChange, paidLabel = "유가만", freeLabel = "무가만" }) {
  return (
    <div className="seg small-seg" title="유/무가 성과 트래킹 시트 기준">
      <button className={!value ? "on" : ""} onClick={() => onChange("")}>전체</button>
      <button className={value === "paid" ? "on" : ""} onClick={() => onChange("paid")}>{paidLabel}</button>
      <button className={value === "free" ? "on" : ""} onClick={() => onChange("free")}>{freeLabel}</button>
    </div>
  );
}
export function PaidBadge({ r }) {
  if (!r || !r.paid) return null;
  return <span className="badge paid" title="유가 영상 (유/무가 성과 트래킹 시트)">유가{r.cost ? ` ${costText(r.cost)}` : ""}</span>;
}
