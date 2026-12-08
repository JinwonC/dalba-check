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

export type BoardRow = { name: string; date: string; item: string; channel: string; payee: string; currency: string; amount: number; note: string; group: string; product: string; keys: string[] };
export type Similar = { row: number; date: string; name: string; amount: string; note: string };
export type Requested = Record<string, { row: number; at: string; by: string }>;

// Choices copied from the marketing board's own drop-down lists (마케팅비 분류코드, 채널분류코드,
// 제품분류코드, Index tabs). The board rejects anything that is not on them.
export const ITEMS: { code: string; name: string; kind: string }[] = [{"code": "B101", "name": "모델", "kind": "브랜드마케팅비"}, {"code": "B102", "name": "촬영", "kind": "브랜드마케팅비"}, {"code": "B103", "name": "PPL 컨텐츠 등", "kind": "브랜드마케팅비"}, {"code": "B104", "name": "PR", "kind": "브랜드마케팅비"}, {"code": "B105", "name": "콜라보", "kind": "브랜드마케팅비"}, {"code": "B199", "name": "기타 컨텐츠 제작", "kind": "브랜드마케팅비"}, {"code": "B201", "name": "TVC", "kind": "브랜드마케팅비"}, {"code": "B202", "name": "OOH", "kind": "브랜드마케팅비"}, {"code": "B203", "name": "디지털", "kind": "브랜드마케팅비"}, {"code": "B204", "name": "CRM(매체)", "kind": "브랜드마케팅비"}, {"code": "B299", "name": "기타 매체광고", "kind": "브랜드마케팅비"}, {"code": "B301", "name": "오프라인 팝업", "kind": "브랜드마케팅비"}, {"code": "B399", "name": "기타 오프라인 이벤트", "kind": "브랜드마케팅비"}, {"code": "P101", "name": "네이버 SA", "kind": "퍼포먼스마케팅비"}, {"code": "P102", "name": "샤오홍슈 SA", "kind": "퍼포먼스마케팅비"}, {"code": "P103", "name": "얀덱스 SA", "kind": "퍼포먼스마케팅비"}, {"code": "P104", "name": "구글 SA", "kind": "퍼포먼스마케팅비"}, {"code": "P199", "name": "기타 SA", "kind": "퍼포먼스마케팅비"}, {"code": "P201", "name": "네이버 DA", "kind": "퍼포먼스마케팅비"}, {"code": "P202", "name": "카카오모먼트 DA", "kind": "퍼포먼스마케팅비"}, {"code": "P203", "name": "메타 DA", "kind": "퍼포먼스마케팅비"}, {"code": "P204", "name": "구글 DA", "kind": "퍼포먼스마케팅비"}, {"code": "P205", "name": "유튜브 DA", "kind": "퍼포먼스마케팅비"}, {"code": "P206", "name": "트위터 DA", "kind": "퍼포먼스마케팅비"}, {"code": "P207", "name": "얀덱스 DA", "kind": "퍼포먼스마케팅비"}, {"code": "P208", "name": "샤오홍슈 DA", "kind": "퍼포먼스마케팅비"}, {"code": "P209", "name": "틱톡 DA", "kind": "퍼포먼스마케팅비"}, {"code": "P299", "name": "기타 DA", "kind": "퍼포먼스마케팅비"}, {"code": "P301", "name": "내부 SA", "kind": "퍼포먼스마케팅비"}, {"code": "P302", "name": "내부 DA", "kind": "퍼포먼스마케팅비"}, {"code": "P303", "name": "패키지", "kind": "퍼포먼스마케팅비"}, {"code": "P399", "name": "기타 내부광고", "kind": "퍼포먼스마케팅비"}, {"code": "C101", "name": "CRM", "kind": "CRM"}, {"code": "H101", "name": "모델(홈쇼핑)", "kind": "홈쇼핑 마케팅비"}, {"code": "H102", "name": "촬영(홈쇼핑)", "kind": "홈쇼핑 마케팅비"}, {"code": "H103", "name": "컨텐츠등(홈쇼핑)", "kind": "홈쇼핑 마케팅비"}, {"code": "H199", "name": "기타 컨텐츠 제작(홈쇼핑)", "kind": "홈쇼핑 마케팅비"}, {"code": "H201", "name": "홈쇼핑 DA", "kind": "홈쇼핑 마케팅비"}, {"code": "H299", "name": "기타 (홈쇼핑)", "kind": "홈쇼핑 마케팅비"}];
export const DEFAULT_ITEM = "PPL 컨텐츠 등";
export const CHANNEL_GROUPS: { label: string; names: string[] }[] = [{"label": "미국", "names": ["미국 공통비용_US", "틱톡샵(미국)_US", "아마존(미국)_US", "자사몰(미국)_US", "미국 B2B_US", "기타 미국채널_US"]}, {"label": "캐나다", "names": ["아마존(캐나다)_CA", "캐나다 B2B_CA", "기타 캐나다채널_CA", "캐나다 공통비용_CA"]}, {"label": "호주·뉴질랜드", "names": ["아마존(호주)_AU", "호주 B2B_AU", "기타 호주채널_AU", "호주 공통비용_AU", "뉴질랜드 B2B_NZ", "기타 뉴질랜드채널_NZ", "뉴질랜드 공통비용_NZ", "북미&오세아니아 공통비용"]}, {"label": "영국", "names": ["아마존(영국)_UK", "틱톡샵(영국)_UK", "영국 B2B_UK", "기타 영국채널_UK", "영국 공통비용_UK"]}, {"label": "독일", "names": ["아마존(독일)_DE", "틱톡샵(독일)_DE", "독일 B2B_DE", "기타 독일채널_DE", "독일 공통비용_DE"]}, {"label": "스페인", "names": ["아마존(스페인)_ES", "틱톡샵(스페인)_ES", "스페인 B2B_ES", "기타 스페인채널_ES", "스페인 공통비용_ES"]}, {"label": "이탈리아", "names": ["아마존(이탈리아)_IT", "틱톡샵(이탈리아)_IT", "이탈리아 B2B_IT", "기타 이탈리아채널_IT", "이탈리아 공통비용_IT"]}, {"label": "프랑스", "names": ["아마존(프랑스)_FR", "틱톡샵(프랑스)_FR", "프랑스 B2B_FR", "기타 프랑스채널_FR", "프랑스 공통비용_FR"]}, {"label": "폴란드·유럽 기타", "names": ["아마존(폴란드)_PL", "폴란드 B2B_PL", "기타 폴란드채널_PL", "폴란드 공통비용_PL", "기타 국가(유럽)", "유럽권 공통비용"]}, {"label": "멕시코·남미", "names": ["아마존(멕시코)_MX", "틱톡샵(멕시코)_MX", "멕시코 B2B_MX", "기타 멕시코채널_MX", "멕시코 공통비용_MX", "기타 국가(남미)", "남미권 공통비용"]}, {"label": "인도", "names": ["인도 B2B_IN", "기타 인도채널_IN", "인도 공통비용_IN"]}];
export const CHANNELS = CHANNEL_GROUPS.flatMap((g) => g.names);
export const GROUPS = ["기타 스킨케어", "미스트", "스킨/토너", "에센스", "크림", "페이스오일", "화장품세트", "선스틱", "선크림", "선파우더/쿠션", "기타 선케어", "마사지크림/젤", "마스크시트", "수면팩", "워시오프팩", "아이패치", "기타 마스크/팩", "클렌징오일", "클렌징젤", "클렌징크림", "클렌징폼", "기타 클렌징", "샴푸", "트리트먼트", "헤어미스트", "기타 헤어케어", "스킨", "올인원", "기타 남성화장품", "바디미스트", "바디클렌저", "아로마테라피", "핸드케어", "기타 바디케어", "파우더", "파운데이션", "기타 베이스메이크업", "립케어", "기타 색조메이크업", "페이스소품", "헤어소품", "기타 뷰티소품", "남녀공용향수", "기타 향수", "아로마/캔들용품", "기타 인테리어 소품", "공기청정용품", "기타 자동차용품", "임산부화장품", "기타 임산부용품", "피부케어기기", "기타 미용기기", "콜라겐", "뷰티푸드", "가르시니아", "기타 다이어트식품"];
export const CURRENCIES = ["USD", "KRW", "JPY", "EUR", "GBP", "AUD", "INR", "CAD", "CNY", "RUB", "SGD", "VND", "THB", "PHP", "MYR", "PLN"];
export const MAX_ROWS = 60;
export const REQUESTED_KEY = "af/requested.json";

export function normalize(rows: string[][]): Upload[] {
  const out: Upload[] = [];
  const seen = new Map<string, number>();
  for (const r of rows) {
    if (!r || !String(r[0] || "").trim()) continue;
    const m = /^\s*(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(String(r[6] || ""));
    if (!m) continue;
    const cost = parseFloat(String(r[2] || "").replace(/[$,\s]/g, ""));
    const link = String(r[7] || "").trim();
    const id = link.split("?")[0].replace(/\/+$/, "").split("/").pop() || "";
    const h = String(r[0]).trim().toLowerCase().replace(/^@/, "");
    const d = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
    // The same link is sometimes logged twice; every row still needs its own key.
    const base = (/^\d{8,}$/.test(id) ? id : [h, d, r[5] || "", out.length].join("_")).replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 150);
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    out.push({
      k: n > 1 ? `${base}_${n}` : base,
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
export function toBoardRows(picked: Upload[], groupOf: (product: string) => string = productGroup): BoardRow[] {
  const g = new Map<string, BoardRow & { n: number }>();
  for (const u of picked) {
    const key = [u.m, u.h, u.d, u.p].join("|");
    const row = g.get(key) ?? { name: u.m === "미기재" ? "" : u.m, date: u.d, item: DEFAULT_ITEM, channel: CHANNELS[0], payee: u.h, currency: "USD", amount: 0, note: "", group: groupOf(u.p), product: u.p, keys: [], n: 0 };
    row.amount += u.c || 0;
    row.n += 1;
    row.keys.push(u.k);
    g.set(key, row);
  }
  return [...g.values()]
    .sort((a, b) => a.date.localeCompare(b.date) || a.payee.localeCompare(b.payee))
    .map(({ n, ...row }) => ({ ...row, amount: Math.round(row.amount * 100) / 100, note: `${Number(row.date.slice(5, 7))}월 컨텐츠 비용 - ${row.payee} ${row.product} 영상 ${n}건` }));
}

export const usd = (n: number | null) => (n == null ? "–" : "$" + n.toLocaleString("en-US", { maximumFractionDigits: n % 1 ? 2 : 0 }));
