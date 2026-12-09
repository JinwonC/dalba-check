/**
 * TikTok Shop 웹훅 수신 서버 (Cloudflare Worker)
 *
 * TikTok이 보내는 이벤트(취소/반품/승인만료 등)를 받아
 *   1) 진짜 TikTok이 보낸 것인지 서명 확인
 *   2) 즉시 200 응답 (늦으면 TikTok이 재전송)
 *   3) 주문 상세(상품·금액·사유)와 구매 경로(제휴 크리에이터 영상/라이브)를 조회해 슬랙으로 전달
 *
 * ⚠️ 비밀값은 이 파일에 넣지 않는다 (공개 저장소).
 *    Cloudflare 대시보드 > Worker > Settings > Variables and Secrets (Secret):
 *      TTS_APP_SECRET     앱 시크릿
 *      SLACK_WEBHOOK_URL  슬랙 Incoming Webhook 주소
 *      TTS_REFRESH_TOKEN  샵 refresh token (없으면 주문 상세 없이 기본 알림만)
 *      SLACK_CS_WEBHOOK_URL (선택) 고객 CS 메시지만 따로 받을 슬랙 채널 주소
 *    wrangler.jsonc vars: TTS_APP_KEY, TTS_SHOP_CIPHER, VERIFY_MODE, SKIP_TYPES, SKIP_STATUSES
 *    D1(DB): 고객 CS 메시지 기록 → GitHub Actions 데일리 리포트가 /report/cs-log 로 조회
 */

import { handleData } from "./data_api.js";

const TYPE_NAMES = {
  1: "주문 상태 변경",
  2: "반품·환불·취소 (Reverse)",
  3: "수령인 주소 변경",
  4: "패키지 변경",
  5: "상품 심사 상태 변경",
  6: "⚠️ 셀러 앱 승인 해제",
  7: "⚠️ 샵 승인 만료 예정",
  11: "취소",
  12: "반품·환불",
  13: "새 고객 CS 대화",
  14: "새 고객 CS 메시지",
};

const STATUS_KO = {
  CANCELLATION_REQUEST_PENDING: "취소 요청 (승인 대기)",
  CANCELLATION_REQUEST_SUCCESS: "취소 승인됨",
  CANCELLATION_REQUEST_CANCEL: "취소 요청 철회",
  CANCELLATION_REQUEST_COMPLETE: "취소 완료",
  RETURN_OR_REFUND_REQUEST_PENDING: "반품·환불 요청 (승인 대기)",
  REFUND_OR_RETURN_REQUEST_REJECT: "반품·환불 거절",
  AWAITING_BUYER_SHIP: "구매자 반송 대기",
  BUYER_SHIPPED_ITEM: "구매자 반송함",
  REJECT_RECEIVE_PACKAGE: "반송품 수령 거절",
  RETURN_OR_REFUND_REQUEST_SUCCESS: "반품·환불 승인됨",
  RETURN_OR_REFUND_REQUEST_CANCEL: "반품·환불 요청 철회",
  RETURN_OR_REFUND_REQUEST_COMPLETE: "반품·환불 완료",
};

const CONTENT_KO = {
  VIDEO: "크리에이터 영상",
  LIVE: "크리에이터 라이브",
  PRE_LIVE: "크리에이터 라이브 예고",
  SHOP: "크리에이터 쇼케이스",
  PROMOTION_PAGE: "프로모션 페이지",
  LINKSHARE: "링크 공유",
};

// 상세 조회가 안 될 때 보여줄 기본 필드
const SHOW_FIELDS = [
  "order_id", "reverse_order_id", "reverse_type", "reverse_order_status", "cancel_id",
  "cancel_status", "return_id", "return_status", "return_type", "package_id", "product_id",
  "status", "conversation_id", "message", "expire_time", "update_time",
];

const enc = new TextEncoder();

async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(text));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// 웹훅 서명: HMAC-SHA256(key = app_secret, message = app_key + 원본 body) → hex, Authorization 헤더
async function verify(env, rawBody, header) {
  if (!env.TTS_APP_KEY || !env.TTS_APP_SECRET || !header) return false;
  const expected = await hmacHex(env.TTS_APP_SECRET, env.TTS_APP_KEY + rawBody);
  return safeEqual(expected, header.trim().toLowerCase());
}

function fmtTime(v) {
  const n = Number(v);
  if (!n) return String(v);
  const ms = n < 1e12 ? n * 1000 : n;
  return new Date(ms).toLocaleString("ko-KR", { timeZone: "America/Los_Angeles" }) + " (LA)";
}

// ───────── TikTok Shop API (주문 상세 / 제휴 주문) ─────────
const API = "https://open-api.tiktokglobalshop.com";
let tokenCache = { token: null, exp: 0 }; // 같은 인스턴스가 살아있는 동안 재사용

async function getAccessToken(env, force = false) {
  if (!force && tokenCache.token && Date.now() < tokenCache.exp) return tokenCache.token;
  const q = new URLSearchParams({
    app_key: env.TTS_APP_KEY, app_secret: env.TTS_APP_SECRET,
    refresh_token: String(env.TTS_REFRESH_TOKEN).trim(), grant_type: "refresh_token",
  });
  const d = await (await fetch("https://auth.tiktok-shops.com/api/v2/token/refresh?" + q)).json();
  if (d.code !== 0) throw new Error("token refresh " + d.code);
  tokenCache = { token: d.data.access_token, exp: Date.now() + 6 * 3600 * 1000 };
  return tokenCache.token;
}

async function tts(env, method, path, query = {}, body = null) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const params = { app_key: env.TTS_APP_KEY, shop_cipher: env.TTS_SHOP_CIPHER,
      timestamp: String(Math.floor(Date.now() / 1000)), ...query };
    const raw = body ? JSON.stringify(body) : "";
    let s = env.TTS_APP_SECRET + path;
    for (const k of Object.keys(params).sort()) s += k + params[k];
    s += raw + env.TTS_APP_SECRET;
    params.sign = await hmacHex(env.TTS_APP_SECRET, s);
    const r = await fetch(API + path + "?" + new URLSearchParams(params), {
      method, body: body ? raw : undefined,
      headers: { "content-type": "application/json",
        "x-tts-access-token": await getAccessToken(env, attempt > 0) },
    });
    const d = await r.json();
    if (d.code === 105002 && attempt === 0) continue; // 토큰 만료 → 갱신 후 1회 재시도
    return d;
  }
}

async function orderDetail(env, orderId) {
  const d = await tts(env, "GET", "/order/202309/orders", { ids: orderId });
  return d.code === 0 ? (d.data.orders || [])[0] || null : null;
}

// 구매 경로: 제휴(크리에이터) 주문이면 영상/라이브와 크리에이터, 아니면 '제휴 아님'
async function purchasePath(env, order) {
  const ct = Number(order.create_time || 0);
  if (!ct) return null;
  const d = await tts(env, "POST", "/affiliate_seller/202410/orders/search", { page_size: "100" },
    { create_time_ge: ct - 120, create_time_lt: ct + 120 });
  if (d.code === 105005) return "확인 불가 (제휴 주문 API 권한 필요)";
  if (d.code !== 0) return null;
  const hit = (d.data.orders || []).find((o) => String(o.id || o.order_id) === String(order.id));
  if (!hit) return "제휴 아님 (공식 계정 라이브·영상, 샵 탭, 검색, 광고 등)";
  const s = (hit.skus || [hit])[0] || {};
  const kind = CONTENT_KO[s.content_type] || s.content_type || "제휴";
  const who = s.creator_username ? ` @${s.creator_username}` : "";
  const link = s.content_type === "VIDEO" && s.creator_username && s.content_id
    ? ` <https://www.tiktok.com/@${s.creator_username}/video/${s.content_id}|영상 보기>` : "";
  return `${kind}${who}${link}`;
}

// ───────── 슬랙 메시지 ─────────
function statusOf(d) {
  const st = d.cancel_status || d.cancellation_status || d.return_status || d.reverse_order_status;
  return STATUS_KO[st] || st || "";
}

function buildBasic(evt, verified) {
  const type = Number(evt.type);
  const d = evt.data || {};
  const lines = [`*[TikTok Shop US] ${TYPE_NAMES[type] || "type " + type}* ${statusOf(d)}`];
  // 반품·취소는 정해진 필드만, 그 외(CS·재고·상품 등)는 받은 필드를 모두 표시
  const fields = (type === 11 || type === 12 || type === 2) ? SHOW_FIELDS : Object.keys(d);
  for (const f of fields) {
    if (d[f] === undefined || d[f] === null || d[f] === "") continue;
    const raw = typeof d[f] === "object" ? JSON.stringify(d[f]) : String(d[f]);
    const val = /time$/.test(f) ? fmtTime(d[f]) : raw;
    lines.push(`• ${f}: \`${val.slice(0, 300)}\``);
  }
  if (evt.timestamp) lines.push(`• 발생: ${fmtTime(evt.timestamp)}`);
  if (!verified) lines.push("⚠️ 서명 불일치 — 테스트 모드라 전달됨 (VERIFY_MODE=log)");
  return lines.join("\n");
}

function buildRich(evt, verified, order, path) {
  const type = Number(evt.type);
  const d = evt.data || {};
  const cur = (order.payment || {}).currency || "USD";
  const lines = [`*[TikTok Shop US] ${TYPE_NAMES[type] || "type " + type} — ${statusOf(d)}*`];
  const items = {};
  for (const li of order.line_items || []) { // 같은 SKU는 수량으로 묶음
    const k = li.sku_id || li.product_name;
    items[k] = items[k] || { li, qty: 0 };
    items[k].qty += 1;
  }
  for (const { li, qty } of Object.values(items)) {
    const name = String(li.product_name || "").replace(/^(\[[^\]]*\]\s*)+/, "");
    const short = name.length > 80 ? name.slice(0, 80) + "…" : name;
    const sku = li.sku_name && li.sku_name !== "Default" ? ` (${li.sku_name})` : "";
    lines.push(`• 상품: ${short}${sku} ×${qty} — ${cur} ${li.sale_price}`);
  }
  lines.push(`• 주문금액: ${cur} ${(order.payment || {}).total_amount ?? "-"} · 주문 ${fmtTime(order.create_time)}`);
  if (order.cancel_reason) {
    const who = order.cancellation_initiator ? ` (${order.cancellation_initiator})` : "";
    lines.push(`• 취소 사유: ${order.cancel_reason}${who}`);
  }
  if (path) lines.push(`• 구매 경로: ${path}`);
  lines.push(`• 주문번호: \`${order.id}\``);
  if (!verified) lines.push("⚠️ 서명 불일치 — 테스트 모드라 전달됨 (VERIFY_MODE=log)");
  return lines.join("\n");
}

// ───────── 고객 CS 메시지 (웹훅 14) ─────────
// 페이로드에 메시지 본문(content)·보낸 사람(sender.role)·유형(type)이 들어있어 별도 API 없이 표시 가능
const CS_SEND_ROLES = ["BUYER"]; // 고객이 보낸 메시지만 슬랙으로 (시스템·로봇·상담원 메시지 제외)

function parseContent(c) {
  if (c && typeof c === "object") return c;
  try { return JSON.parse(c); } catch { return { content: String(c || "") }; }
}

function csSummary(d) {
  const c = parseContent(d.content);
  const type = String(d.type || "").toUpperCase();
  if (type === "TEXT" || typeof c.content === "string" && c.content) return c.content || "";
  if (type === "IMAGE") return `[사진] ${c.url || ""}`.trim();
  if (type === "VIDEO") return `[동영상] ${c.url || ""}`.trim();
  if (type === "ORDER_CARD") return `[주문 첨부] ${c.order_id || ""}`.trim();
  if (type === "PRODUCT_CARD") return `[상품 첨부] ${c.product_name || c.product_id || ""}`.trim();
  if (type === "LOGISTICS_ORDER_CARD") return `[배송 정보 첨부] ${c.order_id || ""}`.trim();
  return `[${type || "메시지"}] ${JSON.stringify(c).slice(0, 200)}`;
}

function csShouldSend(d) {
  const role = String((d.sender || {}).role || "").toUpperCase();
  if (d.is_visible === false) return false;
  return CS_SEND_ROLES.includes(role);
}

async function buildCsText(env, evt) {
  const d = evt.data || {};
  const c = parseContent(d.content);
  const text = csSummary(d).replace(/\n{3,}/g, "\n\n").slice(0, 1500);
  const lines = ["*💬 [TikTok Shop US] 고객 CS 메시지*", ">" + text.split("\n").join("\n>")];
  // 주문 카드가 첨부되면 주문 상품도 표시 (TTS_REFRESH_TOKEN 있을 때)
  if (c.order_id && env.TTS_REFRESH_TOKEN && env.TTS_SHOP_CIPHER) {
    try {
      const o = await orderDetail(env, String(c.order_id));
      if (o) {
        const names = [...new Set((o.line_items || []).map((li) =>
          String(li.product_name || "").replace(/^(\[[^\]]*\]\s*)+/, "").slice(0, 60)))];
        lines.push(`• 주문: \`${o.id}\` · ${o.status} · ${names.join(" / ")}`);
      }
    } catch (e) { console.log("cs order err", e.message); }
  }
  const when = d.create_time || evt.timestamp;
  lines.push(`• ${when ? fmtTime(when) + " · " : ""}대화 \`${d.conversation_id}\``);
  lines.push("→ Seller Center > 고객 서비스(Customer Service)에서 답장");
  return lines.join("\n");
}

// ───────── FBT 입고 (Inbound FBT order status change) ─────────
// 페이로드의 inbound_order_id로 입고 주문 상세를 조회해 계획/입고 수량을 붙인다. D1(DATA)에도 기록.
const num = (v) => Number(v || 0);
const FBT_ST_KO = {
  CREATED: "생성", SHIPPED: "발송", IN_TRANSIT: "운송 중", ARRIVED: "창고 도착", RECEIVING: "입고 중",
  PARTIALLY_RECEIVED: "일부 입고", RECEIVED: "입고 완료", COMPLETED: "입고 완료", CANCELLED: "취소",
  CANCELED: "취소", CLOSED: "종료", WORKING: "작성 중", READY_TO_SHIP: "발송 준비",
  TO_BE_RECEIVED: "입고 대기 (창고 도착 전)",
};
const toMs = (v) => (num(v) < 1e12 ? num(v) * 1000 : num(v));
const laDay = (v) => new Date(toMs(v) - 8 * 3600e3).toISOString().slice(0, 10);
const fmtN = (v) => num(v).toLocaleString("en-US");

async function fbtInboundDetail(env, id) {
  const d = await tts(env, "GET", "/fbt/202409/inbound_orders", { ids: String(id).replace(/^IBR/i, "") });
  if (!d || d.code !== 0) { console.log("fbt detail", d && d.code, d && d.message); return null; }
  return ((d.data || {}).inbound_orders || [])[0] || null;
}

async function logFbt(env, evt, io) {
  if (!env.DATA) return;
  const d = evt.data || {};
  const now = Math.floor(Date.now() / 1000);
  const day = laDay(num(evt.timestamp) || now);
  const st = [env.DATA.prepare(`INSERT OR IGNORE INTO api_rows (dataset, key, date, data, first_seen, updated_at)
      VALUES ('fbt_inbound_events', ?, ?, ?, ?, ?)`)
    .bind(String(evt.tts_notification_id || `${d.inbound_order_id}|${evt.timestamp}`), day, JSON.stringify(evt), now, now)];
  if (io) {
    st.push(env.DATA.prepare(`INSERT INTO api_rows (dataset, key, date, data, first_seen, updated_at)
        VALUES ('fbt_inbound_orders', ?, ?, ?, ?, ?)
        ON CONFLICT(dataset, key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`)
      .bind(String(io.id), laDay(io.create_time),
        JSON.stringify(io), now, now));
  }
  await env.DATA.batch(st);
}

// ───────── FBT 실시간 동기화 ─────────
// 웹훅은 "입고 건 상태가 바뀌었다"만 알려 주고, 창고별 입고 수량은 재고 변동 기록 API에만 있다.
// 그래서 ① FBT 웹훅이 올 때마다 ② 1시간마다(cron) 마지막으로 받은 시각 이후의 재고 변동 기록과
// 진행 중인 입고 건 상세를 다시 받아 D1에 넣는다. (하루 한 번 도는 api_to_d1.py와 같은 키·형식)
const FBT_DONE_SQL = "'RECEIVED','COMPLETED','CANCELLED','CANCELED','CLOSED'";
const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
const pyJson = (o) => JSON.stringify(sortKeys(o));     // api_to_d1.py의 _j()와 같은 모양 (키 정렬) → 같은 값이면 다시 쓰지 않는다
const laDate = (v) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(toMs(v)));
let fbtSyncAt = 0;

async function upsertRows(db, dataset, rows, size) {
  const now = Math.floor(Date.now() / 1000);
  let written = 0;
  for (let i = 0; i < rows.length; i += size) {
    const r = await db.prepare(`INSERT INTO api_rows (dataset, key, date, data, first_seen, updated_at)
      SELECT ?1, json_extract(value,'$.k'), json_extract(value,'$.d'), json_extract(value,'$.j'), ?3, ?3
      FROM json_each(?2) WHERE true
      ON CONFLICT(dataset, key) DO UPDATE SET date = COALESCE(excluded.date, api_rows.date),
        data = excluded.data, updated_at = excluded.updated_at
      WHERE api_rows.data IS NOT excluded.data
        OR (excluded.date IS NOT NULL AND api_rows.date IS NOT excluded.date)`)
      .bind(dataset, JSON.stringify(rows.slice(i, i + size)), now).run();
    written += (r.meta || {}).changes || 0;
  }
  return written;
}

// 틱톡샵 상품 대표 이미지 (상품 × SKU). 아직 저장되지 않은 상품만 한 번에 20개씩 채운다 — 상세 조회가 상품당 1회라서.
async function syncProductImages(env) {
  const have = new Set();
  const ex = await env.DATA.prepare("SELECT key FROM api_rows WHERE dataset = 'product_images'").all();
  for (const r of ex.results || []) have.add(String(r.key).split("|")[0]);
  const ids = [];
  let error = null, total = 0;
  for (const path of ["/product/202502/products/search", "/product/202309/products/search"]) {
    error = null;
    for (let t = "", n = 0; n < 10; n++) {
      const q = { page_size: "100" };
      if (t) q.page_token = t;
      const d = await tts(env, "POST", path, q, { status: "ACTIVATE" });
      if (!d || d.code !== 0) { error = `products ${d && d.code}`; break; }
      for (const p of (d.data || {}).products || []) { total++; if (p.id && !have.has(String(p.id))) ids.push(String(p.id)); }
      const nt = (d.data || {}).next_page_token || "";
      if (!nt || nt === t) break;
      t = nt;
    }
    if (!error) break;
  }
  const pick = (im) => (im && ((im.thumb_urls || [])[0] || (im.urls || [])[0])) || "";
  const rows = [];
  let fetched = 0;
  for (const id of ids.slice(0, 20)) {
    const d = await tts(env, "GET", `/product/202309/products/${id}`);
    if (!d || d.code !== 0) { error = error || `product ${d && d.code}`; continue; }
    fetched++;
    const p = d.data || {}, main = pick((p.main_images || [])[0]);
    const skus = (p.skus || []).length ? p.skus : [{ id: "0" }];
    for (const s of skus) {
      const own = pick((s.sales_attributes || []).map((a) => a.sku_img).find((x) => x && ((x.urls || []).length || (x.thumb_urls || []).length)));
      rows.push({ k: `${id}|${s.id}`, d: null, j: JSON.stringify({ product_id: id, title: p.title || "", sku_id: String(s.id), seller_sku: s.seller_sku || "", image: own || main }) });
    }
  }
  const written = rows.length ? await upsertRows(env.DATA, "product_images", rows, 50) : 0;
  return { products: total, missing: ids.length, fetched, written, error };
}

async function syncFbt(env, minGapSec = 0) {
  if (!env.DATA || !env.TTS_REFRESH_TOKEN || !env.TTS_SHOP_CIPHER) return { skipped: "no_config" };
  const now = Math.floor(Date.now() / 1000);
  if (now - fbtSyncAt < minGapSec) return { skipped: "recent" };   // 웹훅이 몰릴 때 연달아 돌지 않게
  fbtSyncAt = now;
  // 1) 재고 변동 기록: 마지막으로 저장된 기록 2시간 전부터 (최대 3일 전까지만 거슬러 간다)
  const last = await env.DATA.prepare("SELECT MAX(key) AS k FROM api_rows WHERE dataset = 'fbt_inventory_records'").first();
  const lastT = Number(String((last && last.k) || "").split("|")[0]) || 0;
  const from = Math.max(lastT - 2 * 3600, now - 3 * 86400);
  const recs = [], ibrs = new Set();
  let tok = "", pages = 0, error = null;
  for (; pages < 40; pages++) {
    const q = { page_size: "100" };
    if (tok) q.page_token = tok;
    const d = await tts(env, "POST", "/fbt/202410/inventory_records/search", q, { create_time_ge: from, create_time_le: now });
    if (!d || d.code !== 0) { error = `records ${d && d.code}`; break; }
    for (const r of (d.data || {}).inventory_records || []) {
      const o = r.order || {};
      recs.push({ k: `${r.create_time}|${r.fbt_warehouse_id}|${(r.goods || {}).id}|${o.id}|${r.changed_quantity}`.slice(0, 300),
        d: laDate(r.create_time), j: pyJson(r) });
      if (o.type === "INBOUND_ORDER" && o.id) ibrs.add(String(o.id).toUpperCase().replace(/^IBR/, ""));
    }
    const nt = (d.data || {}).next_page_token || "";
    if (!nt || nt === tok) break;
    tok = nt;
  }
  const recWritten = await upsertRows(env.DATA, "fbt_inventory_records", recs, 100);
  // 2) 입고 건 상세: 방금 입고가 찍힌 건 + D1에 있는 진행 중인 건
  const open = await env.DATA.prepare(`SELECT key FROM api_rows a WHERE dataset = 'fbt_inbound_orders' AND NOT EXISTS (
      SELECT 1 FROM json_each(a.data, '$.order_operation_logs') j
      WHERE upper(json_extract(j.value, '$.order_status')) IN (${FBT_DONE_SQL}))`).all();
  for (const r of open.results || []) ibrs.add(String(r.key).toUpperCase().replace(/^IBR/, ""));
  const ids = [...ibrs].filter((x) => /^\d+$/.test(x)).slice(0, 100), orders = [];
  for (let i = 0; i < ids.length; i += 20) {
    const d = await tts(env, "GET", "/fbt/202409/inbound_orders", { ids: ids.slice(i, i + 20).join(",") });
    if (!d || d.code !== 0) { error = error || `orders ${d && d.code}`; continue; }
    for (const io of (d.data || {}).inbound_orders || []) orders.push({ k: String(io.id), d: laDate(io.create_time), j: pyJson(io) });
  }
  const ordWritten = await upsertRows(env.DATA, "fbt_inbound_orders", orders, 5);
  // 3) 현재 재고 스냅샷 (창고×상품). 하루 한 번 적재와 같은 키(오늘 날짜|창고|상품)를 덮어써서 오늘 치가 최신으로 유지된다.
  const today = laDate(now), inv = [];
  let invErr = null;
  for (let t = "", n = 0; n < 30; n++) {
    const q = { page_size: "100" };
    if (t) q.page_token = t;
    const d = await tts(env, "POST", "/fbt/202408/inventory/search", q, {});
    if (!d || d.code !== 0) { invErr = `inventory ${d && d.code}`; break; }
    for (const it of (d.data || {}).inventory || []) {
      const gid = (it.goods || {}).id;
      if (gid) inv.push({ k: `${today}|${it.fbt_warehouse_id}|${gid}`, d: today, j: pyJson(it) });
    }
    const nt = (d.data || {}).next_page_token || "";
    if (!nt || nt === t) break;
    t = nt;
  }
  const invWritten = invErr ? 0 : await upsertRows(env.DATA, "fbt_inventory", inv, 50);
  if (!invErr && inv.length) {
    await env.DATA.prepare("INSERT OR REPLACE INTO api_sync (dataset, date_from, date_to, rows, synced_at) VALUES ('fbt_inventory_live', ?, ?, ?, ?)")
      .bind(today, today, inv.length, now).run();
  }
  error = error || invErr;
  // 지도의 "데이터 갱신" 시각 (조회 자체가 실패했으면 갱신하지 않는다)
  if (!error) {
    await env.DATA.prepare("INSERT OR REPLACE INTO api_sync (dataset, date_from, date_to, rows, synced_at) VALUES ('fbt_live', ?, ?, ?, ?)")
      .bind(laDate(from), laDate(now), recs.length, now).run();
  }
  // 4) 상품 이미지 (실패해도 나머지 동기화 결과에는 영향 없음)
  let images = null;
  try { images = await syncProductImages(env); } catch (e) { images = { error: String(e && e.message) }; }
  const out = { from, pages: pages + 1, records: recs.length, records_written: recWritten, orders: orders.length, orders_written: ordWritten,
    inventory: inv.length, inventory_written: invWritten, images, error };
  console.log("fbt sync", JSON.stringify(out));
  return out;
}

async function buildFbtText(env, evt, verified) {
  const d = evt.data || {};
  const id = d.inbound_order_id;
  let io = null;
  try { io = await fbtInboundDetail(env, id); } catch (e) { console.log("fbt err", e.message); }
  try { await logFbt(env, evt, io); } catch (e) { console.log("fbt log err", e.message); }
  const rawSt = d.inbound_order_status || d.status || d.order_status ||
    (io && ([...(io.order_operation_logs || [])].sort((a, b) => num(b.operate_time) - num(a.operate_time))[0] || {}).order_status) || "";
  const lines = [`*📦 [TikTok Shop US] FBT 입고 — ${FBT_ST_KO[rawSt] || rawSt || "상태 변경"}*`];
  if (!io) {
    for (const [k, v] of Object.entries(d)) {
      if (v === undefined || v === null || v === "") continue;
      const val = /time$/.test(k) ? fmtTime(v) : (typeof v === "object" ? JSON.stringify(v) : String(v));
      lines.push(`• ${k}: \`${val.slice(0, 200)}\``);
    }
    lines.push("• (입고 상세 조회 실패 — 수량은 다음 알림이나 데일리 적재에서 확인)");
  } else {
    const planned = new Map();
    for (const g of io.planned_goods || []) planned.set(String(g.id), { name: g.name || g.reference_code || g.id, plan: num(g.quantity), ok: 0, bad: 0 });
    for (const b of io.received_batches || []) {
      const k = String(b.goods_id);
      const x = planned.get(k) || { name: k, plan: 0, ok: 0, bad: 0 };
      x.ok += num(b.normal_quantity); x.bad += num(b.defective_quantity);
      planned.set(k, x);
    }
    let P = 0, O = 0, B = 0;
    for (const x of planned.values()) { P += x.plan; O += x.ok; B += x.bad; }
    const pct = P ? ` (${Math.round(((O + B) / P) * 100)}%)` : "";
    lines.push(`• 입고번호: \`${io.id}\` · 창고: ${(io.warehouse || {}).name || "-"}`);
    lines.push(`• *합계: ${fmtN(O + B)} / ${fmtN(P)}개${pct}* — 정상 ${fmtN(O)}, 불량 ${fmtN(B)}`);
    const goods = [...planned.values()].sort((a, b) => b.plan - a.plan);
    for (const x of goods.slice(0, 15)) {
      const name = String(x.name).length > 60 ? String(x.name).slice(0, 60) + "…" : x.name;
      lines.push(`   – ${name}: ${fmtN(x.ok + x.bad)}/${fmtN(x.plan)}${x.bad ? ` (불량 ${fmtN(x.bad)})` : ""}`);
    }
    if (goods.length > 15) lines.push(`   – 외 ${goods.length - 15}개 품목`);
    if (io.expect_arrive_time) lines.push(`• 도착 예정: ${fmtTime(io.expect_arrive_time)}`);
    if (io.actual_arrive_time) lines.push(`• 실제 도착: ${fmtTime(io.actual_arrive_time)}`);
    const tr = (io.carriers || []).map((c) => `${c.carrier_name || ""} ${c.tracking_number || ""}`.trim()).filter(Boolean);
    if (tr.length) lines.push(`• 운송장: ${tr.slice(0, 3).join(", ")}${tr.length > 3 ? ` 외 ${tr.length - 3}건` : ""}`);
  }
  if (evt.timestamp) lines.push(`• 발생: ${fmtTime(evt.timestamp)}`);
  if (!verified) lines.push("⚠️ 서명 불일치 — 테스트 모드라 전달됨 (VERIFY_MODE=log)");
  return lines.join("\n");
}

async function buildText(env, evt, verified) {
  if (Number(evt.type) === 14) return buildCsText(env, evt);
  if ((evt.data || {}).inbound_order_id) return buildFbtText(env, evt, verified);
  const orderId = (evt.data || {}).order_id;
  if (!orderId || !env.TTS_REFRESH_TOKEN || !env.TTS_SHOP_CIPHER) return buildBasic(evt, verified);
  try {
    const order = await orderDetail(env, orderId);
    if (!order) return buildBasic(evt, verified);
    let path = null;
    try { path = await purchasePath(env, order); } catch (e) { console.log("path err", e.message); }
    return buildRich(evt, verified, order, path);
  } catch (e) {
    console.log("detail err", e.message);
    return buildBasic(evt, verified);
  }
}

async function seen(id) {
  // 같은 알림 재전송 중복 방지 (데이터센터별 캐시, 1시간)
  if (!id) return false;
  const cache = caches.default;
  const key = new Request("https://dedupe.local/" + encodeURIComponent(id));
  if (await cache.match(key)) return true;
  await cache.put(key, new Response("1", { headers: { "Cache-Control": "max-age=3600" } }));
  return false;
}

// ───────── CS 메시지 기록 (D1, 데일리 리포트용) ─────────
let dbReady = false;
async function ensureDb(env) {
  if (dbReady) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS cs_messages (
    message_id TEXT PRIMARY KEY, conversation_id TEXT, create_time INTEGER,
    role TEXT, msg_type TEXT, text TEXT, visible INTEGER)`).run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_cs_time ON cs_messages(create_time)").run();
  dbReady = true;
}

async function logCs(env, evt) {
  if (!env.DB) return;
  const d = evt.data || {};
  if (d.is_visible === false) return; // 숨김 시스템 메시지는 기록 안 함
  await ensureDb(env);
  const role = String((d.sender || {}).role || "");
  await env.DB.prepare(`INSERT OR IGNORE INTO cs_messages
      (message_id, conversation_id, create_time, role, msg_type, text, visible) VALUES (?,?,?,?,?,?,?)`)
    .bind(String(d.message_id || evt.tts_notification_id || crypto.randomUUID()),
      String(d.conversation_id || ""), Number(d.create_time || evt.timestamp || 0),
      role, String(d.type || ""), csSummary(d).slice(0, 4000), 1).run();
}

async function forward(env, evt, verified) {
  // 슬랙 없이도 Cloudflare 대시보드 > Worker > Logs 에서 수신 여부 확인 가능 (비공개 로그)
  console.log(JSON.stringify({ type: evt.type, verified,
    order_id: (evt.data || {}).order_id || null, id: evt.tts_notification_id || null }));
  if (Number(evt.type) === 14) {
    try { await logCs(env, evt); } catch (e) { console.log("cs log err", e.message); }
  }
  const skip = String(env.SKIP_TYPES || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (skip.includes(String(evt.type))) return "skipped_type";
  // SEND_TYPES(쉼표 구분)가 있으면 그 종류만 슬랙으로. 파트너센터에서 새 웹훅을 켜도 슬랙이 도배되지 않게 한다
  const sendOnly = String(env.SEND_TYPES || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (sendOnly.length && !sendOnly.includes(String(evt.type))) {
    console.log("skipped_not_in_send_types", evt.type);
    return "skipped_not_in_send_types";
  }
  // 같은 건의 후속 단계 알림 줄이기 (예: 취소 '완료'는 '승인' 알림과 중복)
  const skipSt = String(env.SKIP_STATUSES || "").split(",").map((s) => s.trim()).filter(Boolean);
  const d = evt.data || {};
  const st = d.cancel_status || d.cancellation_status || d.return_status;
  if (st && skipSt.includes(st)) return "skipped_status";
  if (Number(evt.type) === 14 && !csShouldSend(evt.data || {})) return "skipped_cs_non_buyer";
  // FBT 입고: FBT_ONLY_IDS(쉼표 구분)가 있으면 그 입고 건만 슬랙으로 (D1 기록은 buildFbtText에서 전부)
  const fbtOnly = String(env.FBT_ONLY_IDS || "").split(",").map((s) => s.trim().replace(/^IBR/i, "")).filter(Boolean);
  const ibr = String((evt.data || {}).inbound_order_id || "").replace(/^IBR/i, "");
  if (ibr && fbtOnly.length && !fbtOnly.includes(ibr)) {
    // 슬랙은 안 보내도 입고 상세는 D1에 남긴다 (아직 입고 전인 IBR도 지도에 보이게)
    let io = null;
    try { io = await fbtInboundDetail(env, ibr); } catch (e) { console.log("fbt err", e.message); }
    try { await logFbt(env, evt, io); } catch (e) { console.log("fbt log err", e.message); }
    return "skipped_fbt_not_tracked";
  }
  if (await seen(evt.tts_notification_id)) return "duplicate";
  if (!env.SLACK_WEBHOOK_URL) {
    console.log("slack: SLACK_WEBHOOK_URL 없음");
    return "no_slack_url";
  }
  const text = await buildText(env, evt, verified);
  // CS 전용 슬랙 채널이 있으면 그쪽으로 (Secret SLACK_CS_WEBHOOK_URL, 선택)
  // FBT 입고 전용 채널(#미국물류)이 있으면 그쪽으로 (Secret SLACK_FBT_WEBHOOK_URL, 선택)
  const isFbt = !!(evt.data || {}).inbound_order_id;
  const target = isFbt && env.SLACK_FBT_WEBHOOK_URL ? env.SLACK_FBT_WEBHOOK_URL
    : (Number(evt.type) === 14 || Number(evt.type) === 13) && env.SLACK_CS_WEBHOOK_URL
      ? env.SLACK_CS_WEBHOOK_URL : env.SLACK_WEBHOOK_URL;
  const r = await fetch(String(target).trim(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  const t = (await r.text()).slice(0, 100);
  console.log(`slack: HTTP ${r.status} ${t}`);
  return `HTTP ${r.status} ${t}`;
}

// ───────── 데일리 리포트용 엔드포인트 ─────────
// 서명: x-report-sign = HMAC-SHA256(app_secret, app_key + body)  (GitHub Actions만 호출)
async function handleReport(request, env, path) {
  const raw = await request.text();
  const sig = request.headers.get("x-report-sign") || "";
  const expected = env.TTS_APP_SECRET
    ? await hmacHex(env.TTS_APP_SECRET, (env.TTS_APP_KEY || "") + raw) : "";
  if (!expected || !safeEqual(expected, sig.trim().toLowerCase())) {
    return new Response("invalid signature", { status: 401 });
  }
  const body = JSON.parse(raw || "{}");
  const json = (o, status = 200) => new Response(JSON.stringify(o), {
    status, headers: { "content-type": "application/json" } });
  if (path === "/report/cs-log") {
    if (!env.DB) return json({ error: "no_db" }, 500);
    await ensureDb(env);
    const r = await env.DB.prepare(`SELECT message_id, conversation_id, create_time, role, msg_type, text
        FROM cs_messages WHERE create_time >= ? AND create_time < ? ORDER BY conversation_id, create_time`)
      .bind(Number(body.from || 0), Number(body.to || 0)).all();
    const first = await env.DB.prepare("SELECT MIN(create_time) AS t FROM cs_messages").first();
    return json({ rows: r.results || [], logging_since: first ? first.t : null });
  }
  if (path === "/report/fbt-sync") return json(await syncFbt(env));   // 점검용: 지금 바로 동기화
  if (path === "/report/notify") {
    const url = body.channel === "cs" && env.SLACK_CS_WEBHOOK_URL ? env.SLACK_CS_WEBHOOK_URL : env.SLACK_WEBHOOK_URL;
    if (!url) return json({ error: "no_slack_url" }, 500);
    const r = await fetch(String(url).trim(), { method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(Array.isArray(body.blocks) && body.blocks.length
        ? { text: String(body.text || ""), blocks: body.blocks } : { text: String(body.text || "") }) });
    return json({ slack: r.status, detail: r.status === 200 ? undefined : (await r.text()).slice(0, 200) });
  }
  return json({ error: "unknown" }, 404);
}

// 점검용: 설정이 들어있는지 '있다/없다'만 공개 (값은 절대 노출하지 않음)
function health(env) {
  const slack = String(env.SLACK_WEBHOOK_URL || "").trim();
  return {
    ok: true,
    app_key: !!env.TTS_APP_KEY,
    app_secret: !!env.TTS_APP_SECRET,
    refresh_token: !!env.TTS_REFRESH_TOKEN,
    shop_cipher: !!env.TTS_SHOP_CIPHER,
    slack_url: !!slack,
    slack_url_format_ok: slack.startsWith("https://hooks.slack.com/"),
    slack_fbt_url: !!String(env.SLACK_FBT_WEBHOOK_URL || "").trim(),
    verify_mode: env.VERIFY_MODE || "enforce",
    skip_types: env.SKIP_TYPES || "",
    send_types: env.SEND_TYPES || "",
    cs_db: !!env.DB,
    data_db: !!env.DATA,
  };
}

export default {
  async fetch(request, env, ctx) {
    if (request.method !== "POST") {
      if (new URL(request.url).pathname === "/health") {
        return new Response(JSON.stringify(health(env)), {
          headers: { "content-type": "application/json" } });
      }
      return new Response("ok", { status: 200 }); // 상태 확인용
    }
    const path = new URL(request.url).pathname;
    if (path.startsWith("/report/")) return handleReport(request, env, path);
    if (path.startsWith("/data/")) return handleData(request, env, path);
    const raw = await request.text();
    const verified = await verify(env, raw, request.headers.get("Authorization"));
    const mode = (env.VERIFY_MODE || "enforce").toLowerCase();
    if (!verified && mode !== "log") {
      return new Response("invalid signature", { status: 401 });
    }
    let evt;
    try {
      evt = JSON.parse(raw);
    } catch {
      return new Response("bad json", { status: 400 });
    }
    // 점검용: 서명이 맞는 요청 + x-debug 헤더면 슬랙 결과를 응답에 포함 (서명 없이는 불가)
    if (verified && request.headers.get("x-debug") === "1") {
      let slack;
      try { slack = await forward(env, evt, verified); } catch (e) { slack = "error: " + e.message; }
      return new Response(JSON.stringify({ code: 0, verified, slack }), {
        headers: { "content-type": "application/json" } });
    }
    // 응답은 바로 하고, 조회·슬랙 전달은 뒤에서 처리
    ctx.waitUntil(forward(env, evt, verified).catch((e) => console.log("forward err", e.message)));
    // FBT 입고 알림이면 창고별 입고 수량(재고 변동 기록)도 바로 다시 받는다
    if ((evt.data || {}).inbound_order_id) {
      ctx.waitUntil(syncFbt(env, 120).catch((e) => console.log("fbt sync err", e.message)));
    }
    return new Response(JSON.stringify({ code: 0, message: "success" }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  },
  // 1시간마다: 웹훅 없이 수량만 바뀐 경우를 잡는다 (wrangler.jsonc triggers.crons)
  async scheduled(event, env, ctx) {
    ctx.waitUntil(syncFbt(env).catch((e) => console.log("fbt sync err", e.message)));
  },
};
