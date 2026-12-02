"""데일리 리포트: 반품·환불·취소 + 고객 CS 인입 내역 → 슬랙 #orders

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
SLACK_CHUNK = 3500  # 슬랙 메시지 1개당 대략 글자 수 (길면 나눠 보냄)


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


def pname(n: str, size=45) -> str:
    n = re.sub(r"^(\[[^\]]*\]\s*)+", "", str(n or "")).strip()
    return n if len(n) <= size else n[:size] + "…"


def topic(text: str) -> str:
    t = text.lower()
    if re.search(r"refund|return|cancel|money back|exchange", t):
        return "반품·환불·취소"
    if re.search(r"where|arriv|ship|deliver|track|package|order status|late|haven'?t (got|received)", t):
        return "배송"
    if re.search(r"damag|broken|leak|wrong|missing|defect|expired", t):
        return "불량·오배송"
    if re.search(r"how (to|do|should)|use|skin|ingredient|apply|routine|allerg|sensitive", t):
        return "제품·사용법"
    if re.search(r"discount|coupon|code|price|sale|promo|free", t):
        return "가격·프로모션"
    return "기타"


def build_refund_section(t0, t1):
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
    trend = f"7일 평균 {avg7:.0f}건 대비 {diff:+.0f}%" + (" ⚠️" if diff >= 50 else "")

    prods = Counter()
    for r in R:
        for li in r.get("return_line_items") or []:
            prods[pname(li.get("product_name"))] += 1
    reasons = Counter(r.get("return_reason_text") or r.get("return_reason") for r in R)
    c_reasons = Counter(c.get("cancel_reason_text") or c.get("cancel_reason") for c in C)
    c_prods = Counter()
    for c in C:
        for li in c.get("cancel_line_items") or []:
            c_prods[pname(li.get("product_name"))] += 1

    def pct(cnt: Counter, total):
        short = lambda k: (str(k)[:38] + "…") if len(str(k)) > 40 else str(k)
        return " · ".join(f"{short(k)} {v / total * 100:.0f}%" for k, v in cnt.most_common(4)) if total else "-"

    L = [f"*1) 반품·환불* — 주문 {len(r_orders)}건 (품목 {len(R)}개) · 환불 ${r_amt:,.0f} · {trend}"]
    if R:
        L.append("• 상품 TOP: " + " · ".join(f"{k} {v}" for k, v in prods.most_common(5)))
        L.append("• 사유: " + pct(reasons, len(R)))
    L.append(f"*취소* — 주문 {len(c_orders)}건 · ${c_amt:,.0f}")
    if C:
        L.append("• 상품 TOP: " + " · ".join(f"{k} {v}" for k, v in c_prods.most_common(4)))
        L.append("• 사유: " + pct(c_reasons, len(C)))

    # ── 확인이 필요한 건 ──
    flags = []
    q = defaultdict(lambda: {"reasons": set(), "items": Counter()})  # 품질·오배송 사유 (주문 단위로 묶음)
    for r in R:
        rs = str(r.get("return_reason_text") or "")
        if any(k in rs.lower() for k in QUALITY_REASONS):
            q[r["order_id"]]["reasons"].add(rs)
            for li in r.get("return_line_items") or []:
                q[r["order_id"]]["items"][pname(li.get("product_name"), 30)] += 1
    for oid, v in q.items():
        items = ", ".join(f"{k}" + (f" ×{n}" if n > 1 else "") for k, n in v["items"].items())
        flags.append(f"🔧 {' / '.join(sorted(v['reasons']))} · {items} · `{oid}`")
    miss = {r["order_id"] for r in R if any(k in str(r.get("return_reason_text") or "").lower() for k in MISSING_PKG)}
    if miss:
        flags.append(f"📦 '배송 분실(Missing package)' 주장 {len(miss)}건 — 셀러센터에서 송장 배송완료 여부 확인")
    for oid in r_orders:  # 고액
        amt = sum(money(r) for r in R if r["order_id"] == oid)
        if amt >= HIGH_VALUE:
            flags.append(f"💰 고액 환불 ${amt:,.0f} · `{oid}`")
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
            flags.append(f"🚩 '못 받음' 환불 반복 · {v['nick']} · 30일 {len(v['missing'])}건")
        elif len(v["orders"]) >= 3:
            flags.append(f"🔁 반품 반복 · {v['nick']} · 30일 주문 {len(v['orders'])}건")
    addr = defaultdict(set)
    for u, v in by_user.items():
        for oid in v["orders"]:
            a = (O.get(oid) or {}).get("recipient_address") or {}
            k = (a.get("address_line1") or "") + "|" + (a.get("postal_code") or "")
            if k.strip("|"):
                addr[k].add(u)
    for k, users in addr.items():
        if len(users) >= 3 and users & today_users:
            flags.append(f"🏠 한 주소에 계정 {len(users)}개 · 우편번호 {k.split('|')[-1]}")
    if flags:
        L.append(f"*확인 필요 {len(flags)}건*")
        L += [f"• {f}" for f in flags[:25]]
        if len(flags) > 25:
            L.append(f"• … 외 {len(flags) - 25}건")
    else:
        L.append("확인 필요 건 없음 ✅")
    stats = {"returns": len(R), "return_orders": len(r_orders), "cancels": len(C), "flags": len(flags)}
    return L, stats


def build_cs_section(t0, t1):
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
        answered_after = any(m["create_time"] >= last_b for m in replies)
        status = "상담원 답변" if human else ("AI 자동답변" if replies else "미응답")
        if replies and not answered_after:
            status += " (마지막 문의 미응답)"
        text = " / ".join(m["text"].replace("\n", " ") for m in buyer)
        items.append((buyer[0]["create_time"], topic(text), status, text, cid))
    items.sort()
    topics = Counter(i[1] for i in items)
    st = Counter(("미응답" in i[2]) for i in items)
    L = [f"*2) 고객 CS* — 문의 대화 {len(items)}건 · 미응답 {st[True]}건"]
    if since and since > t0:
        L.append(f"_(CS 기록은 {datetime.fromtimestamp(since, KST):%m/%d %H:%M} KST부터 — 그 이전 문의는 CS API 권한 승인 후 조회 가능)_")
    if items:
        L.append("• 유형: " + " · ".join(f"{k} {v}" for k, v in topics.most_common()))
        for ts, tp, status, text, cid in items:
            tag = "🔴" if "미응답" in status else ("🤖" if status.startswith("AI") else "🙋")
            short = text if len(text) <= 160 else text[:160] + "…"
            L.append(f"{tag} {datetime.fromtimestamp(ts, KST):%H:%M} [{tp}] {short} — _{status}_")
    stats = {"cs_conversations": len(items), "cs_unanswered": st[True], "cs_rows": len(rows)}
    return L, stats


def chunks(lines):
    buf, out = [], []
    for ln in lines:
        if buf and sum(len(x) + 1 for x in buf) + len(ln) > SLACK_CHUNK:
            out.append("\n".join(buf))
            buf = []
        buf.append(ln)
    if buf:
        out.append("\n".join(buf))
    return out


def main():
    dry = "--dry-run" in sys.argv
    t1 = int(time.time())
    t0 = t1 - 86400
    head = (f"*📋 TikTok Shop US 데일리 리포트* — {datetime.fromtimestamp(t0, KST):%m/%d %H:%M} ~ "
            f"{datetime.fromtimestamp(t1, KST):%m/%d %H:%M} KST  "
            f"(LA {datetime.fromtimestamp(t0, LA):%m/%d %H:%M} ~ {datetime.fromtimestamp(t1, LA):%m/%d %H:%M})")
    stats = {}
    lines = [head, ""]
    try:
        L, s = build_refund_section(t0, t1)
        lines += L
        stats.update(s)
    except Exception as e:
        lines.append(f"*1) 반품·환불* — 조회 실패 ({type(e).__name__})")
        stats["refund_error"] = type(e).__name__
    lines.append("")
    try:
        L, s = build_cs_section(t0, t1)
        lines += L
        stats.update(s)
    except Exception as e:
        lines.append(f"*2) 고객 CS* — 조회 실패 ({type(e).__name__})")
        stats["cs_error"] = type(e).__name__

    parts = chunks(lines)
    if dry:
        print("\n\n----- (다음 메시지) -----\n\n".join(parts))
    else:
        for i, p in enumerate(parts):
            worker("/report/notify", {"text": p if i == 0 else f"_(이어서 {i + 1}/{len(parts)})_\n" + p})
            time.sleep(1)
    print("요약(건수만):", json.dumps(stats), "| 슬랙 메시지", len(parts), "개")
    if "refund_error" in stats and "cs_error" in stats:
        sys.exit(1)


if __name__ == "__main__":
    main()
