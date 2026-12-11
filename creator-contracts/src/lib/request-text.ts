import { invoiceLine, isLive, itemsOf, money, totalVideos, type Fields } from "./template";

// Text for the internal work-request sheet ("요청 업무 내용" column). Pure, so
// the form can preview exactly what will be written.

/** "$800 (조정, 원 계약 $1,000)" when a manager adjusted the amount; otherwise just the fee. */
const fee = (f: Fields) => (f.adjustedFrom !== undefined && f.adjustedFrom !== f.fee ? `${money(f.fee, f.currency)} (조정, 원 계약 ${money(f.adjustedFrom, f.currency)})` : money(f.fee, f.currency));

export const REQUEST_KINDS = ["지출결의서 상신", "계약서 상신"] as const;

/** "11월" or "11~12월" from the contract's start and end dates. */
export function contractMonths(f: Fields): string {
  const a = Number((f.startDate || "").slice(5, 7));
  const b = Number((f.endDate || "").slice(5, 7));
  if (!a && !b) return "";
  if (!b || a === b) return `${a || b}월`;
  if (!a) return `${b}월`;
  return `${a}~${b}월`;
}

export function requestText(f: Fields, opts: { purpose: string; expected?: string; videos?: string[] }): string {
  if (f.invoiceOnly) {
    const out = [`${isLive(f) ? "라이브 " : f.challenge ? "챌린지 " : ""}인보이스 송금 1건 요청`, "", `1. ${f.handle} ${termsLine(f)} | 추진 목적 및 기대효과: ${opts.purpose.trim() || "-"}`];
    if (opts.expected) out.push(`송금 예상일: ${opts.expected}`);
    return out.join("\n");
  }
  const products = itemsOf(f)
    .map((i) => i.product)
    .filter(Boolean)
    .join(", ");
  const months = contractMonths(f);
  if (isLive(f)) {
    const liveTerms = [`틱톡샵 라이브 ${f.hours || 0}시간`, `비용 ${fee(f)} (시간당 ${money(Number(f.hourlyRate) || 0, f.currency)})`];
    if (Number(f.commissionPct) > 0) liveTerms.push(`커미션 ${f.commissionPct}%`);
    const out = [`${months} 라이브 송금 1건 요청`.trim(), "", `1. ${f.handle} 계약기간: ${months} | 계약 조건: ${liveTerms.join(", ")} | 추진 목적 및 기대효과: ${opts.purpose.trim() || "-"}`];
    if (opts.expected) out.push(`송금 예상일: ${opts.expected}`);
    return out.join("\n");
  }
  const terms = [`틱톡샵 영상 ${totalVideos(f)}개`, `비용 ${fee(f)}`];
  if (Number(f.commissionPct) > 0) terms.push(`커미션 ${f.commissionPct}%`);
  const lines = [
    `${months} ${products} 송금 1건 요청`.trim(),
    "",
    `1. ${f.handle} 계약기간: ${months} | 계약 조건: ${terms.join(", ")} | 제품: ${products} | 추진 목적 및 기대효과: ${opts.purpose.trim() || "-"}`,
  ];
  if (opts.expected) lines.push(`송금 예상일: ${opts.expected}`);
  if (opts.videos?.length) lines.push("", ...opts.videos);
  return lines.join("\n");
}

// ---- Several creators in one request ------------------------------------------

export type BatchEntry = { fields: Fields; videos?: { url: string; at: string }[] };

function productsOf(f: Fields): string {
  return itemsOf(f)
    .map((i) => i.product)
    .filter(Boolean)
    .join(", ");
}

/** "계약기간: 11월 | 계약 조건: 틱톡샵 영상 3개, 비용 $350 | 제품: 프로투" */
export function termsLine(f: Fields): string {
  const months = contractMonths(f);
  if (f.invoiceOnly) {
    // No agreement: say what the invoice is for instead of contract terms.
    const what = isLive(f) ? `라이브 ${f.hours || 0}시간 (시간당 ${money(Number(f.hourlyRate) || 0, f.currency)})` : invoiceLine(f);
    const parts = [`인보이스: ${what}`, `비용 ${fee(f)}`];
    if (months) parts.unshift(`기간: ${months}`);
    if (!isLive(f) && productsOf(f)) parts.push(`제품: ${productsOf(f)}`);
    return parts.join(" | ");
  }
  if (isLive(f)) {
    const live = [`틱톡샵 라이브 ${f.hours || 0}시간`, `비용 ${fee(f)} (시간당 ${money(Number(f.hourlyRate) || 0, f.currency)})`];
    if (Number(f.commissionPct) > 0) live.push(`커미션 ${f.commissionPct}%`);
    return `계약기간: ${months} | 계약 조건: ${live.join(", ")}`;
  }
  const terms = [`틱톡샵 영상 ${totalVideos(f)}개`, `비용 ${fee(f)}`];
  if (Number(f.commissionPct) > 0) terms.push(`커미션 ${f.commissionPct}%`);
  return `계약기간: ${months} | 계약 조건: ${terms.join(", ")} | 제품: ${productsOf(f)}`;
}

const same = (values: string[]) => (new Set(values).size === 1 ? values[0] : "");

/** "11월 프로투 계약서 4건 날인 신청". Month and product are left out when the contracts differ. */
export function batchStampTitle(list: BatchEntry[]): string {
  const months = same(list.map((e) => contractMonths(e.fields)));
  const products = same(list.map((e) => productsOf(e.fields)));
  return [months, products, `계약서 ${list.length}건 날인 신청`].filter(Boolean).join(" ");
}

export function batchStampText(list: BatchEntry[], title: string, purpose: string): string {
  const lines = list.map((e, i) => `${i + 1}. ${e.fields.handle} ${termsLine(e.fields)} | 추진 목적 및 기대효과: ${purpose.trim() || "-"}`);
  return [title.trim(), "", ...lines].join("\n");
}

export const batchPaymentTitle = (list: BatchEntry[]) => `지출결의서 ${list.length}건 요청의 건`;

/** "@handle | 11/13 업로드" then that creator's video links, one creator after another. */
export function batchPaymentText(list: BatchEntry[], title: string): string {
  const out = [title.trim()];
  for (const e of list) {
    const videos = e.videos ?? [];
    const last = videos.map((v) => v.at).sort().pop() || "";
    const day = /^\d{4}-(\d{2})-(\d{2})/.exec(last);
    const note = isLive(e.fields) ? `라이브 ${e.fields.hours || 0}시간` : day ? `${Number(day[1])}/${Number(day[2])} 업로드` : "영상 링크 없음";
    out.push(`@${e.fields.handle} | ${note}`, ...videos.map((v) => v.url));
  }
  return out.join("\n");
}
