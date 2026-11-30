/**
 * TikTok Shop 웹훅 수신 서버 (Cloudflare Worker)
 *
 * TikTok이 보내는 이벤트(주문/반품/취소/승인만료 등)를 받아
 *   1) 진짜 TikTok이 보낸 것인지 서명 확인
 *   2) 즉시 200 응답 (늦으면 TikTok이 재전송)
 *   3) 슬랙으로 알림 전달
 *
 * ⚠️ 비밀값은 이 파일에 넣지 않는다 (공개 저장소).
 *    Cloudflare 대시보드 > Worker > Settings > Variables and Secrets 에 등록:
 *      TTS_APP_KEY        (Text)    앱 키
 *      TTS_APP_SECRET     (Secret)  앱 시크릿
 *      SLACK_WEBHOOK_URL  (Secret)  슬랙 Incoming Webhook 주소
 *      VERIFY_MODE        (Text)    "log"   = 서명이 안 맞아도 전달하되 ⚠️ 표시 (첫 테스트용)
 *                                   "enforce" = 서명이 안 맞으면 거부 (테스트 확인 후 이걸로 변경)
 *      SKIP_TYPES         (Text, 선택) 슬랙으로 보내지 않을 타입. 예: "1,4"
 */

const TYPE_NAMES = {
  1: "주문 상태 변경",
  2: "반품·환불·취소 요청 (Reverse)",
  3: "수령인 주소 변경",
  4: "패키지 변경",
  5: "상품 심사 상태 변경",
  6: "⚠️ 셀러 앱 승인 해제",
  7: "⚠️ 샵 승인 만료 예정",
  11: "취소 상태 변경",
  12: "반품·환불 상태 변경",
  13: "새 고객 CS 대화",
  14: "새 고객 CS 메시지",
};

// 슬랙 메시지에 보여줄 필드 (있는 것만)
const SHOW_FIELDS = [
  "order_id", "order_status", "reverse_order_id", "reverse_type", "reverse_order_status",
  "reverse_event_type", "cancel_id", "cancellation_id", "cancel_status", "cancellation_status",
  "return_id", "return_status", "return_type", "return_role", "package_id", "product_id",
  "status", "conversation_id", "message", "expire_time", "update_time", "create_time",
];

async function hmacHex(secret, text) {
  const enc = new TextEncoder();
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

// TikTok Shop 서명: HMAC-SHA256(key = app_secret, message = app_key + 원본 body) → hex, Authorization 헤더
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

function buildSlackText(evt, verified) {
  const type = Number(evt.type);
  const name = TYPE_NAMES[type] || `type ${type}`;
  const d = evt.data || {};
  const lines = [`*[TikTok Shop US] ${name}*`];
  for (const f of SHOW_FIELDS) {
    if (d[f] === undefined || d[f] === null || d[f] === "") continue;
    const val = /time$/.test(f) ? fmtTime(d[f]) : String(d[f]);
    lines.push(`• ${f}: \`${val.slice(0, 200)}\``);
  }
  if (evt.timestamp) lines.push(`• 발생: ${fmtTime(evt.timestamp)}`);
  if (!verified) lines.push("⚠️ 서명 불일치 — 테스트 모드라 전달됨 (VERIFY_MODE=log)");
  return lines.join("\n");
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

async function forward(env, evt, verified) {
  // 슬랙 없이도 Cloudflare 대시보드 > Worker > Logs 에서 수신 여부 확인 가능 (비공개 로그)
  console.log(JSON.stringify({ type: evt.type, verified,
    order_id: (evt.data || {}).order_id || null, id: evt.tts_notification_id || null }));
  const skip = String(env.SKIP_TYPES || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (skip.includes(String(evt.type))) return "skipped_type";
  if (await seen(evt.tts_notification_id)) return "duplicate";
  if (!env.SLACK_WEBHOOK_URL) {
    console.log("slack: SLACK_WEBHOOK_URL 없음");
    return "no_slack_url";
  }
  const r = await fetch(String(env.SLACK_WEBHOOK_URL).trim(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: buildSlackText(evt, verified) }),
  });
  const t = (await r.text()).slice(0, 100);
  console.log(`slack: HTTP ${r.status} ${t}`);
  return `HTTP ${r.status} ${t}`;
}

// 점검용: 설정이 들어있는지 '있다/없다'만 공개 (값은 절대 노출하지 않음)
function health(env) {
  const slack = String(env.SLACK_WEBHOOK_URL || "").trim();
  return {
    ok: true,
    app_key: !!env.TTS_APP_KEY,
    app_secret: !!env.TTS_APP_SECRET,
    slack_url: !!slack,
    slack_url_format_ok: slack.startsWith("https://hooks.slack.com/"),
    verify_mode: env.VERIFY_MODE || "enforce",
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
    // 응답은 바로 하고, 슬랙 전달은 뒤에서 처리
    ctx.waitUntil(forward(env, evt, verified).catch(() => {}));
    return new Response(JSON.stringify({ code: 0, message: "success" }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  },
};
