"""데일리 리포트: 반품·환불·취소 + 고객 CS 인입 내역 → 슬랙 #orders (Block Kit 표 형식)

- 기간: 실행 시점 기준 최근 24시간 (매일 09:05 KST 실행 → 전날 09시 ~ 오늘 09시 KST)
- 반품·취소: TikTok Shop API(return_refund) 직접 조회 (웹훅 누락 영향 없음)
- 고객 CS: Cloudflare 웹훅 서버가 D1에 기록한 메시지를 /report/cs-log 로 조회
- 슬랙 전송: 웹훅 서버 /report/notify (슬랙 주소는 Cloudflare Secret에만 있음)

⚠️ 공개 저장소 → Actions 로그에는 건수만 출력. 고객 메시지·닉네임·주문번호 출력 금지.
사용: python daily_cs_refund_report.py [--dry-run]   (--dry-run: 슬랙 대신 화면 출력, 로컬 전용)
"""
import hashlib
import hmac
import json
import re
import sys
import time
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime
from zoneinfo import ZoneInfo

import requests

from cs_probe import call, APP_KEY, APP_SECRET

WORKER = "https://dalba-tts-webhook.misojinwon.workers.dev"
KST = ZoneInfo("Asia/Seoul")
LA = ZoneInfo("America/Los_Angeles")
QUALITY_REASONS = ("defective", "damaged", "wrong item", "missing item", "missing product",
                   "doesn't match", "does not match", "expired", "leak", "broken")
MISSING_PKG = ("missing package", "package wasn't received", "package lost", "not received")
HIGH_VALUE = 100.0
SPIKE_PCT = 50

REASON_KO = {
    "No longer needed": "필요 없어짐",
    "Missing package": "배송 분실",
    "Missing items": "구성품 누락",
    "Item arrived too late": "배송 늦음",
    "Product wouldn't arrive on time": "배송 지연",
    "Item doesn't match description": "설명과 다름",
    "Product doesn't match description": "설명과 다름",
    "Damaged item or packaging": "파손",
    "Defective item": "불량",
    "Wrong item was sent": "오배송",
    "Bought by mistake": "실수로 구매",
    "Need to change payment method": "결제수단 변경",
    "Order couldn't be delivered": "배송 불가",
    "Package lost": "배송 분실",
    "Need to change shipping address": "주소 변경",
    "Better price available": "더 싼 곳 있음",
}


# ───────── 공통 유틸 ─────────
def _sign(body: str) -> str:
    return hmac.new(APP_SECRET.encode(), (APP_KEY + body).encode(), hashlib.sha256).hexdigest()


def worker(path: str, payload: dict) -> dict:
    body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    r = requests.post(WORKER + path, data=body.encode(), timeout=30,
                      headers={"content-type": "application/json", "x-report-sign": _sign(body),
                               "user-agent": "curl/8"})
    r.raise_for_status()
    return r.json()


def search(path: str, key: str, t0: int, t1: int) -> list:
    out, tok = [], None
    while True:
        q = {"page_size": "50"}
        if tok:
            q["page_token"] = tok
        d = call("POST", path, q, {"create_time_ge": t0, "create_time_lt": t1})
        if d.get("code") != 0:
            raise RuntimeError(f"{path} code={d.get('code')}")
        out += d["data"].get(key) or []
        tok = d["data"].get("next_page_token")
        if not tok:
            return out


def orders(ids) -> dict:
    res, ids = {}, sorted(set(ids))
    for i in range(0, len(ids), 50):
        d = call("GET", "/order/202309/orders", {"ids": ",".join(ids[i:i + 50])})
        for o in (d.get("data") or {}).get("orders") or []:
            res[o["id"]] = o
    return res


def money(r) -> float:
    try:
        return float((r.get("refund_amount") or {}).get("refund_total") or 0)
    except (TypeError, ValueError):
        return 0.0


def pname(n: str, size=34) -> str:
    n = re.sub(r"^(\[[^\]]*\]\s*)+", "", str(n or "")).strip()
    n = re.split(r"\s[|｜–-]\s", n)[0].strip()  # "상품명 | 설명" → 상품명만
    return n if len(n) <= size else n[:size - 1] + "…"


def reason_ko(r: str) -> str:
    r = str(r or "기타")
    if r in REASON_KO:
        return REASON_KO[r]
    return r if len(r) <= 18 else r[:17] + "…"


def topic(text: str) -> str:
    t = text.lower()
    if re.search(r"refund|return|cancel|money back|exchange", t):
        return "반품·환불"
    if re.search(r"damag|broken|leak|wrong|missing|defect|expired", t):
        return "불량·오배송"
    if re.search(r"where|arriv|ship|deliver|track|package|order status|late|haven'?t (got|received)", t):
        return "배송"
    if re.search(r"how (to|do|should)|use|skin|ingredient|apply|routine|allerg|sensitive", t):
        return "제품·사용법"
    if re.search(r"discount|coupon|code|price|sale|promo|free", t):
        return "가격·할인"
    return "기타"


# ───────── 표(고정폭) 그리기: 한글은 2칸으로 계산해 줄을 맞춤 ─────────
def dw(s: str) -> int:
    return sum(2 if unicodedata.east_asian_width(c) in "WF" else 1 for c in str(s))


def pad(s, w, right=False):
    s = str(s)
    while dw(s) > w:
        s = s[:-2] + "…"
    sp = " " * (w - dw(s))
    return sp + s if right else s + sp


def table(headers, rows, widths, right_cols=()):
    line = lambda cells: "  ".join(pad(c, w, i in right_cols) for i, (c, w) in enumerate(zip(cells, widths)))
    sep = "  ".join("─" * w for w in widths)
    return "```\n" + "\n".join([line(headers), sep] + [line(r) for r in rows]) + "\n```"


def bar(p, width=10):
    full = int(round(p / 100 * width))
    return "█" * full + "░" * (width - full)


# ───────── Block Kit 헬퍼 ─────────
def header(t):
    return {"type": "header", "text": {"type": "plain_text", "text": t[:150], "emoji": True}}


def sec(t):
    return {"type": "section", "text": {"type": "mrkdwn", "text": t[:2990]}}


def fields(pairs):
    return {"type": "section", "fields": [{"type": "mrkdwn", "text": f"*{k}*\n{v}"[:1990]} for k, v in pairs[:10]]}


def ctx(t):
    return {"type": "context", "elements": [{"type": "mrkdwn", "text": t[:2990]}]}


DIV = {"type": "divider"}


# ───────── 1) 반품·환불·취소 ─────────
def build_refund_blocks(t0, t1):
    R = search("/return_refund/202309/returns/search", "return_orders", t0, t1)
    C = search("/return_refund/202309/cancellations/search", "cancellations", t0, t1)
    R7 = search("/return_refund/202309/returns/search", "return_orders", t1 - 7 * 86400, t1)
    R30 = search("/return_refund/202309/returns/search", "return_orders", t1 - 30 * 86400, t1)
    O = orders([r["order_id"] for r in R30])

    r_orders = {r["order_id"] for r in R}
    c_orders = {c["order_id"] for c in C}
    r_amt = sum(money(r) for r in R)
    c_amt = sum(money(c) for c in C)
    avg7 = len({r["order_id"] for r in R7}) / 7
    diff = (len(r_orders) / avg7 - 1) * 100 if avg7 else 0
    trend_icon = "🔺" if diff >= SPIKE_PCT else ("▲" if diff > 0 else "▼")

    prods, c_prods = Counter(), Counter()
    for r in R:
        for li in r.get("return_line_items") or []:
            prods[pname(li.get("product_name"))] += 1
    for c in C:
        for li in c.get("cancel_line_items") or []:
            c_prods[pname(li.get("product_name"))] += 1
    reasons = Counter(reason_ko(r.get("return_reason_text") or r.get("return_reason")) for r in R)
    c_reasons = Counter(reason_ko(c.get("cancel_reason_text") or c.get("cancel_reason")) for c in C)

    B = [header("🔄 반품·환불·취소"),
         fields([("반품 주문", f"{len(r_orders)}건  (품목 {len(R)}개)"),
                 ("환불 금액", f"${r_amt:,.0f}"),
                 ("7일 평균 대비", f"{trend_icon} {diff:+.0f}%  (평균 {avg7:.0f}건/일)"),
                 ("취소 주문", f"{len(c_orders)}건  ·  ${c_amt:,.0f}")])]
    if diff >= SPIKE_PCT:
        B.append(sec(f"⚠️ *반품이 평소보다 {diff:.0f}% 많습니다.* 가격·프로모션 변경이나 배송 문제를 확인해 보세요."))
    if R:
        B.append(sec("*반품 상품 TOP 5*\n" + table(
            ["상품", "건수"], [[k, v] for k, v in prods.most_common(5)], [36, 4], right_cols=(1,))))
        B.append(sec("*반품 사유*\n" + table(
            ["사유", "비율", ""],
            [[k, f"{v / len(R) * 100:.0f}%", bar(v / len(R) * 100)] for k, v in reasons.most_common(5)],
            [14, 4, 10], right_cols=(1,))))
    if C:
        B.append(sec("*취소 상품 TOP 3*  ·  *취소 사유*\n" + table(
            ["상품", "건수"], [[k, v] for k, v in c_prods.most_common(3)], [36, 4], right_cols=(1,)) + "\n" + table(
            ["사유", "비율", ""],
            [[k, f"{v / len(C) * 100:.0f}%", bar(v / len(C) * 100)] for k, v in c_reasons.most_common(4)],
            [14, 4, 10], right_cols=(1,))))

    # ── 확인 필요 ──
    q = defaultdict(lambda: {"reasons": set(), "items": Counter()})
    for r in R:
        rs = str(r.get("return_reason_text") or "")
        if any(k in rs.lower() for k in QUALITY_REASONS):
            q[r["order_id"]]["reasons"].add(reason_ko(rs))
            for li in r.get("return_line_items") or []:
                q[r["order_id"]]["items"][pname(li.get("product_name"), 26)] += 1
    q_rows = []
    for oid, v in q.items():
        item, n = v["items"].most_common(1)[0] if v["items"] else ("-", 0)
        more = f" 외 {len(v['items']) - 1}" if len(v["items"]) > 1 else ""
        q_rows.append(["/".join(sorted(v["reasons"])), item + more, sum(v["items"].values()), oid])
    q_rows.sort(key=lambda x: x[0])

    others = []
    miss = {r["order_id"] for r in R if any(k in str(r.get("return_reason_text") or "").lower() for k in MISSING_PKG)}
    if miss:
        others.append(f"📦 *배송 분실 주장 {len(miss)}건* — 셀러센터에서 송장 배송완료 여부 확인")
    for oid in r_orders:
        amt = sum(money(r) for r in R if r["order_id"] == oid)
        if amt >= HIGH_VALUE:
            others.append(f"💰 *고액 환불* ${amt:,.0f} · `{oid}`")
    by_user = defaultdict(lambda: {"orders": set(), "missing": set(), "nick": ""})
    for r in R30:
        o = O.get(r["order_id"]) or {}
        u = o.get("user_id")
        if not u:
            continue
        by_user[u]["orders"].add(r["order_id"])
        by_user[u]["nick"] = o.get("buyer_nickname") or ""
        if any(k in str(r.get("return_reason_text") or "").lower() for k in MISSING_PKG):
            by_user[u]["missing"].add(r["order_id"])
    today_users = {(O.get(oid) or {}).get("user_id") for oid in r_orders}
    for u in today_users:
        v = by_user.get(u)
        if not v:
            continue
        if len(v["missing"]) >= 2:
            others.append(f"🚩 *'못 받음' 환불 반복* · {v['nick']} · 30일 {len(v['missing'])}건")
        elif len(v["orders"]) >= 3:
            others.append(f"🔁 *반품 반복* · {v['nick']} · 30일 주문 {len(v['orders'])}건")
    addr = defaultdict(set)
    for u, v in by_user.items():
        for oid in v["orders"]:
            a = (O.get(oid) or {}).get("recipient_address") or {}
            k = (a.get("address_line1") or "") + "|" + (a.get("postal_code") or "")
            if k.strip("|"):
                addr[k].add(u)
    for k, users in addr.items():
        if len(users) >= 3 and users & today_users:
            others.append(f"🏠 *한 주소에 계정 {len(users)}개* · 우편번호 {k.split('|')[-1]}")

    n_flags = len(q_rows) + len(others)
    B.append(DIV)
    B.append(header(f"⚠️ 확인 필요 {n_flags}건" if n_flags else "✅ 확인 필요 건 없음"))
    if q_rows:
        B.append(sec(f"*🔧 품질·오배송 ({len(q_rows)})*\n" + table(
            ["사유", "상품", "수량", "주문번호"], q_rows[:18], [12, 28, 4, 18], right_cols=(2,))))
        if len(q_rows) > 18:
            B.append(ctx(f"… 외 {len(q_rows) - 18}건"))
    if others:
        B.append(sec("\n".join(others[:15])))
    stats = {"returns": len(R), "return_orders": len(r_orders), "cancels": len(C), "flags": n_flags}
    return B, stats


# ───────── 2) 고객 CS ─────────
def build_cs_blocks(t0, t1):
    d = worker("/report/cs-log", {"from": t0, "to": t1})
    rows = d.get("rows") or []
    since = d.get("logging_since")
    conv = defaultdict(list)
    for r in rows:
        conv[r["conversation_id"]].append(r)
    items = []
    for cid, ms in conv.items():
        ms.sort(key=lambda m: m["create_time"])
        buyer = [m for m in ms if m["role"] == "BUYER"]
        if not buyer:
            continue
        last_b = buyer[-1]["create_time"]
        replies = [m for m in ms if m["role"] not in ("BUYER", "SYSTEM") and m["create_time"] >= buyer[0]["create_time"]]
        human = [m for m in replies if m["role"] != "ROBOT"]
        if not replies or not any(m["create_time"] >= last_b for m in replies):
            status = "미응답"
        else:
            status = "상담원" if human else "AI"
        text = " / ".join(m["text"].replace("\n", " ") for m in buyer)
        items.append({"ts": buyer[0]["create_time"], "topic": topic(text), "status": status, "text": text})
    order = {"미응답": 0, "상담원": 1, "AI": 2}
    items.sort(key=lambda i: (order[i["status"]], i["ts"]))
    st = Counter(i["status"] for i in items)
    topics = Counter(i["topic"] for i in items)

    B = [header("💬 고객 CS"),
         fields([("문의 대화", f"{len(items)}건"), ("🔴 미응답", f"{st['미응답']}건"),
                 ("🙋 상담원 답변", f"{st['상담원']}건"), ("🤖 AI 자동답변", f"{st['AI']}건")])]
    if since and since > t0:
        B.append(ctx(f"CS 기록은 {datetime.fromtimestamp(since, KST):%m/%d %H:%M} KST부터 시작 — "
                     "그 이전 문의는 CS API 권한 승인 후 조회 가능"))
    if topics:
        B.append(sec("*문의 유형*\n" + table(
            ["유형", "건수", ""],
            [[k, v, bar(v / len(items) * 100)] for k, v in topics.most_common()],
            [12, 4, 10], right_cols=(1,))))
    icon = {"미응답": "🔴", "상담원": "🙋", "AI": "🤖"}
    lines = []
    for i in items:
        short = i["text"] if len(i["text"]) <= 140 else i["text"][:140] + "…"
        lines.append(f"{icon[i['status']]} `{datetime.fromtimestamp(i['ts'], KST):%H:%M}` *[{i['topic']}]* {short}")
    if lines:
        B.append(sec("*문의 목록*  _(🔴 미응답 → 🙋 상담원 → 🤖 AI 순)_"))
    # 섹션 하나는 3000자 제한 → 나눠 담기
    buf = []
    for ln in lines:
        if buf and sum(len(x) + 1 for x in buf) + len(ln) > 2800:
            B.append(sec("\n".join(buf)))
            buf = []
        buf.append(ln)
    if buf:
        B.append(sec("\n".join(buf)))
    stats = {"cs_conversations": len(items), "cs_unanswered": st["미응답"], "cs_rows": len(rows)}
    return B, stats


def split_messages(blocks, limit=45):
    """슬랙 메시지당 블록 50개 제한 → 나눠 보냄"""
    return [blocks[i:i + limit] for i in range(0, len(blocks), limit)] or [[]]


def render_text(blocks) -> str:
    """dry-run 화면 확인용"""
    out = []
    for b in blocks:
        if b["type"] == "header":
            out.append("\n## " + b["text"]["text"])
        elif b["type"] == "divider":
            out.append("―" * 40)
        elif b["type"] == "context":
            out.append("(" + b["elements"][0]["text"] + ")")
        elif "fields" in b:
            out.append(" | ".join(f["text"].replace("\n", ": ") for f in b["fields"]))
        else:
            out.append(b["text"]["text"])
    return "\n".join(out)


def main():
    dry = "--dry-run" in sys.argv
    t1 = int(time.time())
    t0 = t1 - 86400
    now_k = datetime.fromtimestamp(t1, KST)
    title = f"📋 TikTok Shop US 데일리 리포트 · {now_k:%m/%d}({'월화수목금토일'[now_k.weekday()]})"
    period = (f"기간: {datetime.fromtimestamp(t0, KST):%m/%d %H:%M} ~ {datetime.fromtimestamp(t1, KST):%m/%d %H:%M} KST"
              f"  (LA {datetime.fromtimestamp(t0, LA):%m/%d %H:%M} ~ {datetime.fromtimestamp(t1, LA):%m/%d %H:%M})")
    stats = {}
    blocks = [header(title), ctx(period)]
    try:
        b, s = build_refund_blocks(t0, t1)
        blocks += b
        stats.update(s)
    except Exception as e:
        blocks.append(sec(f"*🔄 반품·환불* — 조회 실패 ({type(e).__name__})"))
        stats["refund_error"] = type(e).__name__
    blocks.append(DIV)
    try:
        b, s = build_cs_blocks(t0, t1)
        blocks += b
        stats.update(s)
    except Exception as e:
        blocks.append(sec(f"*💬 고객 CS* — 조회 실패 ({type(e).__name__})"))
        stats["cs_error"] = type(e).__name__

    fallback = (f"TikTok Shop US 데일리 리포트 — 반품 {stats.get('return_orders', '?')}건 · "
                f"취소 {stats.get('cancels', '?')}건 · CS {stats.get('cs_conversations', '?')}건")
    msgs = split_messages(blocks)
    if dry:
        for m in msgs:
            print(render_text(m))
        print("\n블록 수:", len(blocks), "| 최대 섹션 글자:", max(len(b.get("text", {}).get("text", "")) for b in blocks))
    else:
        for i, m in enumerate(msgs):
            res = worker("/report/notify", {"text": fallback, "blocks": m})
            if res.get("slack") != 200:  # 블록 형식이 거부되면 글자 형식으로 다시 보냄
                print("블록 전송 실패", res.get("slack"), "→ 텍스트로 재전송")
                res = worker("/report/notify", {"text": render_text(m)[:39000]})
                if res.get("slack") != 200:
                    raise RuntimeError(f"slack status {res.get('slack')}")
            time.sleep(1)
    print("요약(건수만):", json.dumps(stats), "| 슬랙 메시지", len(msgs), "개")
    if "refund_error" in stats and "cs_error" in stats:
        sys.exit(1)


if __name__ == "__main__":
    main()
