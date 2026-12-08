"use client";
// 마켓(국가) 목록. 새 국가를 추가하려면 여기에 한 줄 + Worker(webhook/data_api.js MARKETS, wrangler.jsonc)에 DB 연결.
//  code: Worker에 보내는 마켓 코드 / tz: 날짜 기준 / cur: 통화 기호 / locale: 숫자 표기
export const MARKETS = [
  { code: "US", flag: "🇺🇸", name: "미국", store: "d'Alba US Store", tz: "LA 기준", cur: "$", locale: "en-US" },
  { code: "UK", flag: "🇬🇧", name: "영국", store: "d'Alba UK Store", tz: "런던 기준", cur: "£", locale: "en-GB" },
  // { code: "DE", flag: "🇩🇪", name: "독일", store: "d'Alba DE Store", tz: "베를린 기준", cur: "€", locale: "de-DE" },
];
const KEY = "market";

// 지금 선택된 마켓 코드 (브라우저에 저장, 기본 US)
export function getMarket() {
  if (typeof window === "undefined") return MARKETS[0].code;
  try {
    const v = localStorage.getItem(KEY);
    if (MARKETS.some((m) => m.code === v)) return v;
  } catch {}
  return MARKETS[0].code;
}
export const marketInfo = () => MARKETS.find((m) => m.code === getMarket()) || MARKETS[0];

// 마켓을 바꾸면 화면을 새로 불러 모든 데이터를 그 마켓 것으로 다시 받는다
export function switchMarket(code) {
  if (!MARKETS.some((m) => m.code === code) || code === getMarket()) return;
  try { localStorage.setItem(KEY, code); } catch {}
  window.location.reload();
}
