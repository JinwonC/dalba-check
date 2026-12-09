"""TikTok Shop / TikTok Ads API → Cloudflare D1 (api_rows 테이블)

API 응답을 거의 그대로(JSON) 데이터셋별로 저장한다. 웹 대시보드·분석은 D1에서 꺼내 쓴다.
저장은 Worker /data/ingest (kind="rows") 로 하고, 값이 바뀐 행만 기록된다 (upsert).
빈 응답이면 아무것도 지우지 않는다 → API가 아직 집계 전인 날짜를 덮어쓰지 않음.

사용:
  python api_to_d1.py                         # 전체 데이터셋, LA 기준 최근 7일
  python api_to_d1.py 14                      # 최근 14일
  python api_to_d1.py 2026-11-01 2026-12-07   # 기간 지정 (백필)
  python api_to_d1.py 2026-11-01 2026-12-07 --only orders,returns
  python api_to_d1.py 7 --skip orders

데이터셋 (D1 api_rows.dataset):
  일자별 성과   shop_daily, product_daily, sku_daily, live_sessions, live_products(우리 계정 방송×제품)
  주문·CS       orders(고객 개인정보 제외), returns, cancellations
  정산          finance_statements, finance_transactions, finance_payments, finance_unsettled(미정산 스냅샷), finance_withdrawals
  기타          sku_source_daily(202611), shop_hourly(최근 7일만 조회 가능), products(카탈로그)
  제품×유입     product_source_daily (제품×일자, 셀러/제휴 × LIVE/VIDEO/상품카드 실제 값 — 셀러 센터와 일치)
  제품×채널     product_channel_daily (제품×일자×VIDEO/LIVE/PRODUCT_CARD, 셀러/제휴 구분)
  제휴          affiliate_orders, sample_applications, target_collaborations, open_collaborations
  프로모션      promotions, coupons
  3PL 재고      code_map(바코드↔국내 코드), hanjin_inventory(한진 창고 재고, 구글 시트에서 읽음)
  물류·재고     warehouses, fbt_warehouses, fbt_inventory(일자별 스냅샷), fbt_inventory_records, fbt_inbound_orders, shops
               (+ Worker가 웹훅으로 실시간 기록: fbt_inbound_events, fbt_inbound_orders)
  광고          ads_gmv_campaign, ads_gmv_item, ads_spark

권한(scope)이 없는 API(code 105005 등)는 경고만 남기고 다음 데이터셋으로 넘어간다.
그 외 실패가 있으면 마지막에 실패 목록을 출력하고 종료코드 1.
"""
import hashlib
import hmac
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta
from urllib.parse import quote, urlencode
from zoneinfo import ZoneInfo

import requests

import video_perf_upsert as vp            # 앱 키·시크릿·샵 cipher·토큰 (기존 스크립트와 동일한 곳)
from token_manager import get_valid_token, handle_token_expired
from tiktok_to_d1 import post             # Worker /data/ingest 서명 전송

BASE = "https://open-api.tiktokglobalshop.com"
APP_KEY = vp.VIDEO_APP_KEY
APP_SECRET = vp.VIDEO_APP_SECRET
SHOP_CIPHER = vp.VIDEO_SHOP_CIPHER
LA = ZoneInfo("America/Los_Angeles")
DEFAULT_DAYS = 7
MAX_POST_BYTES = 700_000                  # D1 한 값 2MB 제한보다 넉넉히 작게
NO_SCOPE_CODES = {105005, 105006, 105007}   # 권한 없음 계열

# 최근 N일 모드에서 데이터셋별 최소 재조회 기간 (나중에 바뀌는 값: 커미션 정산, 정산서 등)
LOOKBACK_MIN = {"affiliate_orders": 35, "finance_statements": 14, "finance_payments": 14,
                "returns": 14, "cancellations": 14}


class NoScope(Exception):
    pass


class ApiFail(Exception):
    pass


# ───────── TikTok Shop API ─────────
def _sign(path: str, params: dict, body: str = "") -> str:
    s = APP_SECRET + path
    for k in sorted(params):
        if k in ("sign", "access_token"):
            continue
        s += k + str(params[k])
    s += body + APP_SECRET
    return hmac.new(APP_SECRET.encode(), s.encode(), hashlib.sha256).hexdigest()


def tts(method: str, path: str, query: dict | None = None, body: dict | None = None,
        shop: bool = True) -> dict:
    """서명 호출. 성공하면 data(dict) 반환. 권한 없음 → NoScope, 그 외 3회 실패 → ApiFail."""
    raw = json.dumps(body, separators=(",", ":")) if body is not None else ""
    token = get_valid_token(vp.VIDEO_ACCESS_TOKEN, vp.VIDEO_REFRESH_TOKEN)
    last = ""
    for attempt in range(1, 5):
        params = {"app_key": APP_KEY, "timestamp": str(int(time.time())),
                  **({"shop_cipher": SHOP_CIPHER} if shop else {}),
                  **{k: str(v) for k, v in (query or {}).items() if v not in (None, "")}}
        params["sign"] = _sign(path, params, raw)
        url = BASE + path + "?" + urlencode(params, quote_via=quote)
        headers = {"content-type": "application/json", "x-tts-access-token": token}
        try:
            r = requests.request(method, url, headers=headers, data=raw.encode() if raw else None, timeout=60)
            d = r.json()
        except Exception as e:
            last = f"{type(e).__name__}: {str(e)[:120]}"
            time.sleep(3 * attempt)
            continue
        code = d.get("code")
        if code == 0:
            return d.get("data") or {}
        if code == 105002:                          # 토큰 만료
            nt = handle_token_expired(vp.VIDEO_REFRESH_TOKEN)
            if nt:
                token = nt
                continue
        if code in NO_SCOPE_CODES:
            raise NoScope(f"code={code} {str(d.get('message'))[:120]}")
        last = f"code={code} {str(d.get('message'))[:150]}"
        if code == 28001022:                        # 분석 API: 조회 가능 기간 밖
            return {}
        if code in (36009003, 106001, 106002):      # 파라미터 오류 → 재시도해도 같음
            break
        time.sleep(3 * attempt)
    raise ApiFail(f"{method} {path}: {last}")


def paged(method: str, path: str, list_key: str, query: dict | None = None, body: dict | None = None,
          page_size: int = 100, token_in_body: bool = False, max_pages: int = 5000):
    """next_page_token 으로 끝까지. 항목을 하나씩 yield."""
    tok = None
    for _ in range(max_pages):
        q = dict(query or {})
        b = dict(body) if body is not None else None
        if token_in_body:
            b = {**(b or {}), "page_size": page_size, **({"page_token": tok} if tok else {})}
        else:
            q["page_size"] = page_size
            if tok:
                q["page_token"] = tok
        d = tts(method, path, q, b)
        for it in d.get(list_key) or []:
            yield it
        nt = d.get("next_page_token") or ""
        if not nt or nt == tok:
            return
        tok = nt
        time.sleep(0.15)


# ───────── 날짜 도우미 ─────────
def la_date(ts) -> str | None:
    try:
        ts = int(ts)
    except (TypeError, ValueError):
        return None
    if ts > 10**12:
        ts //= 1000
    return datetime.fromtimestamp(ts, LA).strftime("%Y-%m-%d") if ts > 0 else None


def la_ts(day: str) -> int:
    return int(datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=LA).timestamp())


def next_day(day: str) -> str:
    return (datetime.strptime(day, "%Y-%m-%d") + timedelta(days=1)).strftime("%Y-%m-%d")


def day_list(d0: str, d1: str) -> list[str]:
    out, d = [], d0
    while d <= d1:
        out.append(d)
        d = next_day(d)
    return out


# ───────── D1 전송 ─────────
def _j(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


class Sink:
    """데이터셋 하나의 행을 모아 크기 단위로 Worker에 보낸다."""

    def __init__(self, dataset: str):
        self.dataset, self.buf, self.size, self.count, self.written = dataset, [], 0, 0, 0

    def add(self, key: str, date: str | None, obj):
        j = _j(obj)
        row = {"k": str(key)[:300], "d": date, "j": j}
        n = len(j.encode()) + len(row["k"]) + 40
        if self.buf and self.size + n > MAX_POST_BYTES:
            self.flush()
        self.buf.append(row)
        self.size += n
        self.count += 1

    def flush(self, sync: dict | None = None):
        if not self.buf and not sync:
            return
        payload = {"kind": "rows", "dataset": self.dataset, "rows": self.buf}
        if sync:
            payload["sync"] = sync
        res = post(payload)
        self.written += int(res.get("written", 0) or 0)
        self.buf, self.size = [], 0


# ───────── 데이터셋: 일자별 성과 (분석 API, 날짜는 샵 시간대) ─────────
def ds_shop_daily(sink, days, **_):
    for day in days:
        d = tts("GET", "/analytics/202509/shop/performance",
                {"start_date_ge": day, "end_date_lt": next_day(day), "granularity": "ALL", "currency": "USD"})
        for iv in (d.get("performance") or {}).get("intervals") or []:
            if iv.get("sales") or iv.get("traffic"):
                sink.add(day, day, iv)


def _daily_list(sink, days, path, list_key, id_field="id"):
    for day in days:
        for it in paged("GET", path, list_key, {"start_date_ge": day, "end_date_lt": next_day(day),
                                                 "currency": "USD", "sort_field": "gmv", "sort_order": "DESC"}):
            sink.add(f"{day}|{it.get(id_field)}", day, it)


def ds_product_daily(sink, days, **_):
    _daily_list(sink, days, "/analytics/202509/shop_products/performance", "products")


def ds_product_source_daily(sink, days, **_):
    """제품×일자 유입별 성과(202611). 셀러 센터 제품 분석 화면과 같은 값:
    seller_live / seller_video / seller_product_card / affiliate_live / affiliate_video / search / shop_tab / others / total."""
    for day in days:
        for it in paged("GET", "/analytics/202611/shop_products/performance", "products",
                        {"start_date_ge": day, "end_date_lt": next_day(day), "currency": "USD"}):
            sink.add(f"{day}|{it.get('id')}", day, it)


def ds_sku_daily(sink, days, **_):
    _daily_list(sink, days, "/analytics/202509/shop_skus/performance", "skus")


def ds_live_sessions(sink, days, **_):
    for day in days:
        for it in paged("GET", "/analytics/202509/shop_lives/performance", "live_stream_sessions",
                        {"start_date_ge": day, "end_date_lt": next_day(day), "currency": "USD",
                         "sort_field": "gmv", "sort_order": "DESC"}):
            sink.add(str(it.get("id")), day, it)


def ds_live_products(sink, days, **_):
    """우리 계정(공식·마케팅) 라이브 방송 × 제품 성과. 제휴 크리에이터 방송은 API가 빈 값을 준다.
    금액(direct_gmv)은 '방송에서 직접 결제된 주문' 기준이라 live_sessions 의 gmv 보다 작다."""
    for day in days:
        for acct in ("OFFICIAL_ACCOUNTS", "MARKETING_ACCOUNTS"):
            for lv in paged("GET", "/analytics/202509/shop_lives/performance", "live_stream_sessions",
                            {"start_date_ge": day, "end_date_lt": next_day(day), "currency": "USD",
                             "account_type": acct}):
                lid = str(lv.get("id"))
                d = tts("GET", f"/analytics/202512/shop/{lid}/products_performance", {"currency": "USD"})
                for pr in d.get("products") or []:
                    sink.add(f"{lid}|{pr.get('id')}", la_date(lv.get("start_time")) or day,
                             {**pr, "live_id": lid, "username": lv.get("username"),
                              "start_time": lv.get("start_time"), "end_time": lv.get("end_time"),
                              "title": lv.get("title"), "account_type": acct})
                time.sleep(0.15)


# ───────── 데이터셋: 주문·반품·취소 (시간 범위) ─────────
ORDER_DROP = {"buyer_email", "buyer_message", "buyer_nickname", "buyer_avatar", "cpf", "cpf_name",
              "recipient_address"}


def strip_order(o: dict) -> dict:
    """고객 개인정보 제거. 배송지는 주/도시 단위만 남긴다."""
    out = {k: v for k, v in o.items() if k not in ORDER_DROP}
    addr = o.get("recipient_address") or {}
    geo = {}
    for di in addr.get("district_info") or []:
        lvl = str(di.get("address_level_name") or di.get("address_level") or "")
        if lvl.lower() in ("country", "state", "city", "l0", "l1", "l2"):
            geo[lvl] = di.get("address_name")
    if addr.get("region_code"):
        geo["region_code"] = addr.get("region_code")
    if geo:
        out["recipient_geo"] = geo
    return out


def _time_windows(t0: int, t1: int, step: int = 86400):
    a = t0
    while a < t1:
        b = min(a + step, t1)
        yield a, b
        a = b


def _search(sink, path, list_key, id_field, t0, t1, by, page_size, transform=None, date_field="create_time",
            extra_body=None, sort_field=None):
    for a, b in _time_windows(t0, t1):
        body = {f"{by}_ge": a, f"{by}_lt": b, **(extra_body or {})}
        q = {"sort_field": sort_field} if sort_field else None
        for it in paged("POST", path, list_key, q, body, page_size=page_size):
            obj = transform(it) if transform else it
            sink.add(str(it.get(id_field)), la_date(it.get(date_field)), obj)


def ds_orders(sink, t0, t1, mode, **_):
    # 백필은 생성일 기준, 매일 모드는 수정일 기준 (상태 변경까지 반영)
    _search(sink, "/order/202309/orders/search", "orders", "id", t0, t1,
            "create_time" if mode == "range" else "update_time", 100, strip_order,
            sort_field="create_time")


def ds_returns(sink, t0, t1, mode, **_):
    _search(sink, "/return_refund/202309/returns/search", "return_orders", "return_id", t0, t1,
            "create_time" if mode == "range" else "update_time", 50)


def ds_cancellations(sink, t0, t1, mode, **_):
    _search(sink, "/return_refund/202309/cancellations/search", "cancellations", "cancel_id", t0, t1,
            "create_time" if mode == "range" else "update_time", 50)


# ───────── 데이터셋: 정산 ─────────
def ds_finance_statements(sink, t0, t1, ctx, **_):
    ids = []
    for st in paged("GET", "/finance/202309/statements", "statements",
                    {"statement_time_ge": t0, "statement_time_lt": t1, "sort_field": "statement_time"}):
        sink.add(str(st.get("id")), la_date(st.get("statement_time")), st)
        ids.append((str(st.get("id")), la_date(st.get("statement_time"))))
    ctx["statement_ids"] = ids


def ds_finance_transactions(sink, ctx, t0, t1, **_):
    ids = ctx.get("statement_ids")
    if ids is None:   # 정산서 단계를 건너뛰었으면 여기서 목록만 다시 받는다
        ids = [(str(s.get("id")), la_date(s.get("statement_time"))) for s in
               paged("GET", "/finance/202309/statements", "statements",
                     {"statement_time_ge": t0, "statement_time_lt": t1, "sort_field": "statement_time"})]
    for sid, sday in ids:
        for tx in paged("GET", f"/finance/202501/statements/{sid}/statement_transactions", "transactions",
                        {"sort_field": "order_create_time"}):
            sink.add(f"{sid}|{tx.get('id')}", la_date(tx.get("order_create_time")) or sday,
                     {**tx, "statement_id": sid})


def ds_finance_payments(sink, t0, t1, **_):
    for p in paged("GET", "/finance/202309/payments", "payments",
                   {"create_time_ge": t0, "create_time_lt": t1, "sort_field": "create_time"}):
        sink.add(str(p.get("id")), la_date(p.get("create_time")), p)


def ds_finance_unsettled(sink, **_):
    """아직 정산 안 된 주문별 예상 정산액. 오늘 시점 스냅샷 → seen_date 가 가장 최근인 행만 '현재 미정산'."""
    today = datetime.now(LA).strftime("%Y-%m-%d")
    for t in paged("GET", "/finance/202507/orders/unsettled", "transactions",
                   {"sort_field": "order_create_time"}):
        sink.add(str(t.get("id")), la_date(t.get("order_create_time")), {**t, "seen_date": today})


def ds_finance_withdrawals(sink, **_):
    """출금·정산 입금 등 잔액 이동 내역 (전체)."""
    for w in paged("GET", "/finance/202309/withdrawals", "withdrawals",
                   {"types": "WITHDRAW,SETTLE,TRANSFER,REVERSE"}):
        sink.add(str(w.get("id")), la_date(w.get("create_time")), w)


def ds_products(sink, **_):
    """제품 카탈로그 (제품·SKU·심사 상태·창고별 재고)."""
    for pr in paged("POST", "/product/202502/products/search", "products", None, {}, page_size=100):
        sink.add(str(pr.get("id")), None, pr)


def ds_shop_hourly(sink, days, **_):
    """시간대별 샵 성과. API가 최근 7일만 허용(28001022) → 그보다 오래된 날짜는 건너뛴다."""
    for day in days:
        try:
            d = tts("GET", f"/analytics/202510/shop/performance/{day}/performance_per_hour", {"currency": "USD"})
        except ApiFail as e:
            if "28001022" in str(e):
                continue
            raise
        for iv in (d.get("performance") or {}).get("intervals") or []:
            sink.add(f"{day}|{int(iv.get('index') or 0):02d}", day, {**iv, "date": day})


def ds_sku_source_daily(sink, days, **_):
    """SKU×일자 성과(202611, 셀러 센터 By SKU 화면)."""
    for day in days:
        for it in paged("GET", "/analytics/202611/shop_skus/performance", "skus",
                        {"start_date_ge": day, "end_date_lt": next_day(day), "currency": "USD"}):
            sink.add(f"{day}|{it.get('sku_id') or it.get('id')}", day, it)


# ───────── 데이터셋: 제휴 ─────────
def _amt(x) -> float:
    try:
        return float((x or {}).get("amount") or 0)
    except (TypeError, ValueError):
        return 0.0


# 제휴 주문의 content_type → 분석 API의 콘텐츠 유형 (VIDEO/LIVE 외 쇼케이스·링크 공유 등은 상품카드로 본다)
def _af_channel(ct) -> str:
    return ct if ct in ("VIDEO", "LIVE") else "PRODUCT_CARD"


def _af_add(agg: dict, o: dict):
    """제휴 주문 한 건을 (일자, 상품, 콘텐츠 유형)별 합계에 더한다."""
    day = la_date(o.get("create_time"))
    for sk in o.get("skus") or []:
        q = int(sk.get("quantity") or 0)
        x = agg.setdefault((day, str(sk.get("product_id")), _af_channel(sk.get("content_type"))),
                           {"units": 0, "gmv": 0.0, "commission_base": 0.0, "est_commission": 0.0, "order_lines": 0})
        x["units"] += q
        x["gmv"] += _amt(sk.get("price")) * q
        x["commission_base"] += _amt(sk.get("estimated_commission_base"))
        x["est_commission"] += _amt(sk.get("estimated_paid_commission"))
        x["order_lines"] += 1


def _af_orders(t0, t1):
    for a, b in _time_windows(t0, t1):
        yield from paged("POST", "/affiliate_seller/202410/orders/search", "orders", None,
                         {"create_time_ge": a, "create_time_lt": b})


def ds_affiliate_orders(sink, t0, t1, ctx, **_):
    agg = {}
    for o in _af_orders(t0, t1):
        sink.add(str(o.get("id")), la_date(o.get("create_time")), o)
        _af_add(agg, o)
    ctx["af_agg"] = agg          # product_channel_daily 에서 재사용


def ds_product_channel_daily(sink, days, d0, d1, ctx, **_):
    """제품 × 일자 × 콘텐츠 유형(VIDEO/LIVE/PRODUCT_CARD) 성과 + 셀러/제휴 구분.

    total     = 상품 상세 분석 API의 콘텐츠 유형별 판매·트래픽 (셀러+제휴 합)
    affiliate = 제휴 주문 API를 주문 생성일(LA)·상품·콘텐츠 유형으로 합산
    seller    = total - affiliate (추정값). 두 API의 집계 기준(귀속 방식, 금액 기준)이 달라 정확히 맞지 않는다.
                12/4~12/5 검증에서 479행 중 31행이 음수였다 → 합산해서 볼 때만 쓰고, 행 단위로는 total/affiliate 원값을 쓴다.
    """
    agg = ctx.get("af_agg")
    if agg is None or not any(k[0] == days[0] for k in agg):     # 제휴 주문 단계를 안 돌렸거나 기간이 다르면 직접 받는다
        agg = {}
        for o in _af_orders(la_ts(days[0]), la_ts(next_day(days[-1]))):
            _af_add(agg, o)
    want = set(days)
    # 기간 안에 움직임이 있었던 상품 (목록 API 한 번) + 제휴 주문에만 있는 상품
    pids = {str(p.get("id")) for p in paged("GET", "/analytics/202509/shop_products/performance", "products",
                                            {"start_date_ge": d0, "end_date_lt": next_day(d1), "currency": "USD",
                                             "sort_field": "gmv", "sort_order": "DESC"}) if p.get("id")}
    pids |= {k[1] for k in agg if k[0] in want}
    for pid in sorted(pids):
        a = d0
        while a <= d1:                                            # 상세 API는 한 번에 30일까지
            b = min((datetime.strptime(a, "%Y-%m-%d") + timedelta(days=29)).strftime("%Y-%m-%d"), d1)
            d = tts("GET", f"/analytics/202509/shop_products/{pid}/performance",
                    {"start_date_ge": a, "end_date_lt": next_day(b), "granularity": "1D", "currency": "USD"})
            seen = set()
            for iv in (d.get("performance") or {}).get("intervals") or []:
                day = iv.get("start_date")
                if day not in want:
                    continue
                tr = {x.get("content_type"): x.get("traffic") or {} for x in (iv.get("traffic") or {}).get("breakdowns") or []}
                for x in (iv.get("sales") or {}).get("breakdowns") or []:
                    ch, sales = x.get("content_type"), x.get("sales") or {}
                    af = agg.get((day, pid, ch))
                    t = tr.get(ch) or {}
                    if not (af or sales.get("items_sold") or _amt(sales.get("gmv")) or t.get("impressions") or t.get("page_views")):
                        continue
                    seen.add((day, ch))
                    sink.add(f"{day}|{pid}|{ch}", day, _channel_row(pid, day, ch, sales, t, af))
            for (day, p2, ch), af in agg.items():                 # 분석 API엔 없고 제휴 주문만 있는 조합
                if p2 == pid and a <= day <= b and day in want and (day, ch) not in seen:
                    sink.add(f"{day}|{pid}|{ch}", day, _channel_row(pid, day, ch, {}, {}, af))
            a = next_day(b)
            time.sleep(0.1)


def _channel_row(pid, day, ch, sales, traffic, af):
    tg, ti = round(_amt(sales.get("gmv")), 2), int(sales.get("items_sold") or 0)
    af = af or {"units": 0, "gmv": 0.0, "commission_base": 0.0, "est_commission": 0.0, "order_lines": 0}
    afr = {k: (round(v, 2) if isinstance(v, float) else v) for k, v in af.items()}
    return {"product_id": pid, "date": day, "content_type": ch,
            "total": {"gmv": tg, "items_sold": ti, "avg_customers": sales.get("avg_customers") or 0},
            "traffic": traffic,
            "affiliate": afr,
            "seller_est": {"units": ti - afr["units"], "gmv": round(tg - afr["gmv"], 2)}}


def ds_sample_applications(sink, **_):
    # API가 최신 10,000건까지만 조회 허용(98001004) → 한도에 닿으면 거기까지 받은 것으로 정상 종료
    try:
        for s in paged("POST", "/affiliate_seller/202508/sample_applications/search", "sample_applications",
                       None, {}, page_size=50):
            sink.add(str(s.get("id")), None, s)
    except ApiFail as e:
        if "98001004" not in str(e):
            raise
        print("  ℹ️ sample_applications: API 한도(최신 10,000건)까지 수집")


def ds_target_collaborations(sink, **_):
    # 상태 필터가 필수 → 진행 중(VALID, CANCELING)과 끝난 것(COMPLETED)을 모두 조회
    for status in ("VALID", "CANCELING", "COMPLETED"):
        for c in paged("POST", "/affiliate_seller/202508/target_collaborations/search", "target_collaborations",
                       None, {"collaboration_status": status}, page_size=100):
            sink.add(str(c.get("id")), la_date(c.get("start_time")), {**c, "collaboration_status": status})


def ds_open_collaborations(sink, **_):
    for c in paged("POST", "/affiliate_seller/202412/open_collaborations/search", "open_collaborations",
                   None, {}, page_size=100):
        sink.add(str(c.get("id")), None, c)


# ───────── 데이터셋: 프로모션 ─────────
def ds_promotions(sink, **_):
    for a in paged("POST", "/promotion/202309/activities/search", "activities", None, {},
                   page_size=100, token_in_body=True):
        sink.add(str(a.get("id")), la_date(a.get("begin_time")), a)


def ds_coupons(sink, **_):
    for c in paged("POST", "/promotion/202406/coupons/search", "coupons", None, {}, page_size=100):
        sink.add(str(c.get("id")), None, c)


# ───────── 데이터셋: 물류·재고·샵 ─────────
def ds_warehouses(sink, **_):
    for w in tts("GET", "/logistics/202309/warehouses").get("warehouses") or []:
        sink.add(str(w.get("id")), None, w)


def ds_fbt_warehouses(sink, **_):
    for w in tts("GET", "/fbt/202408/warehouses").get("warehouses") or []:
        sink.add(str(w.get("fbt_warehouse_id")), None, w)


def ds_fbt_inventory(sink, **_):
    today = datetime.now(LA).strftime("%Y-%m-%d")      # 오늘 시점 재고 → 날짜별로 쌓아 추이를 본다
    for it in paged("POST", "/fbt/202408/inventory/search", "inventory", None, {}, page_size=100):
        goods = it.get("goods") or {}
        gid = goods.get("id") or goods.get("goods_id") or _j(goods)[:80]
        sink.add(f"{today}|{it.get('fbt_warehouse_id')}|{gid}", today, it)


def ds_fbt_inventory_records(sink, t0, t1, ctx, **_):
    """재고 변동 기록 (입고·출고 등 한 건씩). 입고 주문 ID를 모아 다음 단계에서 상세를 받는다."""
    inbound = set()
    for a, b in _time_windows(t0, t1):
        for r in paged("POST", "/fbt/202410/inventory_records/search", "inventory_records", None,
                       {"create_time_ge": a, "create_time_le": b - 1}, page_size=100):
            o = r.get("order") or {}
            key = f"{r.get('create_time')}|{r.get('fbt_warehouse_id')}|{(r.get('goods') or {}).get('id')}|{o.get('id')}|{r.get('changed_quantity')}"
            sink.add(key, la_date(r.get("create_time")), r)
            if o.get("type") == "INBOUND_ORDER" and o.get("id"):
                inbound.add(str(o["id"]).upper().removeprefix("IBR"))   # 상세 API는 숫자만 받는다
    ctx["inbound_ids"] = inbound


FBT_DONE = {"RECEIVED", "COMPLETED", "CANCELLED", "CANCELED", "CLOSED"}
FBT_IDS_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fbt_inbound_ids.txt")


def _fbt_d1_ids() -> tuple:
    """D1에 이미 있는 입고 주문을 (아직 안 끝난 것, 끝난 것)으로 나눠 돌려준다.
    안 끝난 것은 조회 기간 밖이어도 계속 갱신하고, 끝난 것은 다시 받지 않는다."""
    from tiktok_to_d1 import WORKER
    key = hmac.new(APP_SECRET.encode(), b"dashboard-read-v1", hashlib.sha256).hexdigest()
    try:
        r = requests.post(WORKER + "/data/query", timeout=60, headers={"x-dash-key": key},
                          json={"op": "api_rows", "dataset": "fbt_inbound_orders", "limit": 5000})
        rows = r.json().get("rows") or []
    except Exception as e:
        print(f"  ⚠️ 기존 입고 주문 조회 실패 (건너뜀): {type(e).__name__}")
        return set(), set()
    out, done = set(), set()
    for x in rows:
        logs = sorted((x.get("data") or {}).get("order_operation_logs") or [],
                      key=lambda l: l.get("operate_time") or 0)
        if not logs or str(logs[-1].get("order_status")).upper() not in FBT_DONE:
            out.add(str(x.get("key")).upper().removeprefix("IBR"))
        else:
            done.add(str(x.get("key")).upper().removeprefix("IBR"))
    return out, done


def _fbt_seed_ids() -> set:
    """fbt_inbound_ids.txt: 아직 입고 기록이 없는 IBR을 손으로 적어 두는 목록 (한 줄에 하나, # 주석)."""
    if not os.path.exists(FBT_IDS_FILE):
        return set()
    out = set()
    for line in open(FBT_IDS_FILE, encoding="utf-8"):
        v = line.split("#")[0].strip().upper().removeprefix("IBR")
        if v.isdigit():
            out.add(v)
    return out


def ds_fbt_inbound_orders(sink, ctx, **_):
    """입고 주문 상세 (계획 수량, 배치별 입고 수량, 상태 이력).
    대상: 조회 기간에 재고 변동이 있었던 IBR + D1에 있는 미완료 IBR + fbt_inbound_ids.txt 중 D1에 완료로 없는 것.
    (입고 주문 '목록' API가 없어, 아직 한 개도 입고되지 않은 새 IBR은 웹훅이나 위 파일로만 알 수 있다.)"""
    open_ids, done_ids = _fbt_d1_ids()
    ids = sorted(set(ctx.get("inbound_ids") or []) | open_ids | (_fbt_seed_ids() - done_ids))
    for i in range(0, len(ids), 20):
        d = tts("GET", "/fbt/202409/inbound_orders", {"ids": ",".join(ids[i:i + 20])})
        for io in d.get("inbound_orders") or []:
            sink.add(str(io.get("id")), la_date(io.get("create_time")), io)


def ds_shops(sink, **_):
    for s in tts("GET", "/authorization/202309/shops", shop=False).get("shops") or []:
        s = {k: v for k, v in s.items() if k != "cipher"}
        sink.add(str(s.get("id")), None, s)


# ───────── 데이터셋: 광고 (TikTok Ads API, 기존 스크립트 재사용) ─────────
def _ads_chunks(d0: str, d1: str, size: int = 30):
    a = d0
    while a <= d1:
        b = min((datetime.strptime(a, "%Y-%m-%d") + timedelta(days=size - 1)).strftime("%Y-%m-%d"), d1)
        yield a, b
        a = next_day(b)


def ds_ads_gmv_campaign(sink, d0, d1, **_):
    import tiktok_ads as ta
    token = ta.get_token()
    for a, b in _ads_chunks(d0, d1):
        for r in ta.fetch_campaign_rows(token, a, b):
            row = dict(zip(ta.CAMP_HEADERS, r))
            sink.add(f"{r[0]}|{r[1]}", r[0], row)


def ds_ads_gmv_item(sink, d0, d1, **_):
    import tiktok_ads as ta
    token = ta.get_token()
    for a, b in _ads_chunks(d0, d1):
        for r in ta.fetch_all_item_rows(token, a, b):
            row = dict(zip(ta.ITEM_HEADERS, r))
            sink.add(f"{r[0]}|{r[2]}|{r[4]}|{r[1]}", r[0], row)


def ds_ads_spark(sink, d0, d1, **_):
    import tiktok_spark_ads as ts
    token = ts.get_token()
    for a, b in _ads_chunks(d0, d1):
        for r in ts.fetch_all(token, a, b):
            row = dict(zip(ts.HEADERS, r))
            sink.add(f"{r[0]}|{r[1]}", r[0], row)


# ───────── 3PL(한진) 재고: 구글 시트 "2026년 미국 DOS" → D1 ─────────
# "HANJIN inv" 탭 = 한진 창고 재고 (Product Sku = 바코드, 채널용은 -OY/-MKT 같은 꼬리표가 붙는다)
# "매칭 코드" 탭 = 바코드(Ean Code, H열) ↔ 국내 코드(Model, E열)
DOS_SHEET_ID = "1MlK2EM3ai-TD_36-LrcM4zd6q1hqE0Wl8lNSiU1BQWI"
_dos_cache = {}


def _dos_values(tab: str) -> list:
    """서비스 계정으로 탭 전체를 읽는다. 계정 파일이 없거나 시트 권한이 없으면 NoScope (경고만 하고 넘어감)."""
    if tab in _dos_cache:
        return _dos_cache[tab]
    if not os.path.exists("service_account.json"):
        raise NoScope("service_account.json 없음 (이 실행에서는 시트를 읽지 않음)")
    import gspread
    from google.oauth2.service_account import Credentials
    try:
        creds = Credentials.from_service_account_file(
            "service_account.json", scopes=["https://www.googleapis.com/auth/spreadsheets.readonly"])
        vals = gspread.authorize(creds).open_by_key(DOS_SHEET_ID).worksheet(tab).get_all_values()
    except (gspread.exceptions.APIError, gspread.exceptions.SpreadsheetNotFound, PermissionError) as e:
        raise NoScope(f"'2026년 미국 DOS' 시트를 읽지 못함 — 서비스 계정에 보기 권한 공유 필요 ({type(e).__name__})")
    _dos_cache[tab] = vals
    return vals


def _num(v) -> int:
    try:
        return int(float(str(v).replace(",", "").strip() or 0))
    except ValueError:
        return 0


def code_map_rows(values: list) -> dict:
    """매칭 코드 탭 → {바코드: {ean, code(대표), name, codes:[{code,name,n}]}}.
    한 바코드에 국내 코드가 여러 개면(KR/US/JP판, 세트) US로 끝나는 코드를, 없으면 가장 자주 나온 코드를 대표로 쓴다."""
    head = [str(h).strip().lower() for h in (values[0] if values else [])]
    ci = lambda name, default: head.index(name) if name in head else default
    c_model, c_name, c_ean = ci("model", 4), ci("model name", 5), ci("ean code", 7)
    acc = {}
    for r in values[1:]:
        if len(r) <= max(c_model, c_ean):
            continue
        ean, code = str(r[c_ean]).strip(), str(r[c_model]).strip()
        if not re.fullmatch(r"\d{8,14}", ean) or not code:
            continue
        e = acc.setdefault(ean, {}).setdefault(code, {"code": code, "name": "", "n": 0})
        e["n"] += 1
        e["name"] = e["name"] or (str(r[c_name]).strip() if len(r) > c_name else "")
    out = {}
    for ean, codes in acc.items():
        lst = sorted(codes.values(), key=lambda x: (-x["n"], x["code"]))
        best = next((x for x in lst if x["code"].upper().endswith("US")), lst[0])
        out[ean] = {"ean": ean, "code": best["code"], "name": best["name"], "codes": lst}
    return out


def hanjin_rows(values: list, cmap: dict) -> list:
    """HANJIN inv 탭 → 행 목록. 보험용 가짜 품목(ROUTEINS…)은 뺀다. 바코드로 국내 코드를 붙인다."""
    head = [str(h).strip().lower() for h in (values[0] if values else [])]
    ci = lambda name, default: head.index(name) if name in head else default
    c = {k: ci(n, d) for k, n, d in [("location", "location", 0), ("sku", "product sku", 2), ("name", "product name", 3),
         ("non_shippable", "non-shippalbe", 4), ("shippable", "shippable", 5), ("on_hand", "on hand", 6),
         ("in_transit", "in transit", 7), ("allocated", "allocated qty", 8), ("available", "available qty", 9)]}
    out = []
    for r in values[1:]:
        r = list(r) + [""] * 12
        sku = str(r[c["sku"]]).strip()
        if not sku or sku.upper().startswith("ROUTEINS"):
            continue
        m = re.match(r"(\d{8,14})(?:-(\w+))?$", sku)
        barcode = m.group(1) if m else ""
        hit = cmap.get(barcode) or {}
        row = {"sku": sku, "barcode": barcode, "tag": (m.group(2) or "") if m else "", "name": str(r[c["name"]]).strip(),
               "location": str(r[c["location"]]).strip(), "code": hit.get("code", ""), "code_name": hit.get("name", "")}
        for k in ("non_shippable", "shippable", "on_hand", "in_transit", "allocated", "available"):
            row[k] = _num(r[c[k]])
        out.append(row)
    return out


def ds_code_map(sink, **_):
    for ean, row in code_map_rows(_dos_values("매칭 코드")).items():
        sink.add(ean, None, row)


def ds_hanjin_inventory(sink, **_):
    today = datetime.now(LA).strftime("%Y-%m-%d")      # 오늘 시점 재고 → 날짜별로 쌓는다 (조회는 가장 최근 날짜)
    cmap = code_map_rows(_dos_values("매칭 코드"))
    for row in hanjin_rows(_dos_values("HANJIN inv"), cmap):
        sink.add(f"{today}|{row['sku']}", today, row)


DATASETS = [
    ("shop_daily", ds_shop_daily),
    ("product_daily", ds_product_daily),
    ("product_source_daily", ds_product_source_daily),
    ("sku_source_daily", ds_sku_source_daily),
    ("shop_hourly", ds_shop_hourly),
    ("products", ds_products),
    ("sku_daily", ds_sku_daily),
    ("live_sessions", ds_live_sessions),
    ("live_products", ds_live_products),
    ("affiliate_orders", ds_affiliate_orders),
    ("product_channel_daily", ds_product_channel_daily),
    ("sample_applications", ds_sample_applications),
    ("target_collaborations", ds_target_collaborations),
    ("open_collaborations", ds_open_collaborations),
    ("promotions", ds_promotions),
    ("coupons", ds_coupons),
    ("warehouses", ds_warehouses),
    ("fbt_warehouses", ds_fbt_warehouses),
    ("fbt_inventory", ds_fbt_inventory),
    ("fbt_inventory_records", ds_fbt_inventory_records),
    ("fbt_inbound_orders", ds_fbt_inbound_orders),
    ("code_map", ds_code_map),
    ("hanjin_inventory", ds_hanjin_inventory),
    ("shops", ds_shops),
    ("ads_gmv_campaign", ds_ads_gmv_campaign),
    ("ads_gmv_item", ds_ads_gmv_item),
    ("ads_spark", ds_ads_spark),
    ("returns", ds_returns),
    ("cancellations", ds_cancellations),
    ("finance_statements", ds_finance_statements),
    ("finance_transactions", ds_finance_transactions),
    ("finance_payments", ds_finance_payments),
    ("finance_unsettled", ds_finance_unsettled),
    ("finance_withdrawals", ds_finance_withdrawals),
    ("orders", ds_orders),
]


def parse_args(argv):
    only = skip = None
    rest = []
    i = 0
    while i < len(argv):
        if argv[i] in ("--only", "--skip") and i + 1 < len(argv):
            vals = {x.strip() for x in argv[i + 1].split(",") if x.strip()}
            if argv[i] == "--only":
                only = vals
            else:
                skip = vals
            i += 2
            continue
        rest.append(argv[i])
        i += 1
    today = datetime.now(LA).date()
    if len(rest) >= 2:
        return "range", rest[0], rest[1], None, only, skip
    n = int(rest[0]) if rest and rest[0].isdigit() else DEFAULT_DAYS
    d0 = (today - timedelta(days=n)).strftime("%Y-%m-%d")
    d1 = (today - timedelta(days=1)).strftime("%Y-%m-%d")
    return "recent", d0, d1, n, only, skip


def main():
    mode, d0, d1, n, only, skip = parse_args(sys.argv[1:])
    names = [nm for nm, _ in DATASETS]
    bad = (only or set()) - set(names)
    if bad:
        print(f"알 수 없는 데이터셋: {', '.join(sorted(bad))}\n가능: {', '.join(names)}")
        sys.exit(2)
    print(f"\n=== TikTok API → D1 [{d0} ~ {d1}, {mode}] ===", flush=True)
    ctx, failed, noscope, summary = {}, [], [], []
    for name, fn in DATASETS:
        if (only and name not in only) or (skip and name in skip):
            continue
        a = d0
        if mode == "recent" and name in LOOKBACK_MIN:
            a = min(d0, (datetime.strptime(d1, "%Y-%m-%d") - timedelta(days=LOOKBACK_MIN[name] - 1)).strftime("%Y-%m-%d"))
        t0 = la_ts(a)
        t1 = la_ts(next_day(d1)) if mode == "range" else int(time.time())
        sink = Sink(name)
        started = time.time()
        try:
            fn(sink=sink, days=day_list(a, d1), d0=a, d1=d1, t0=t0, t1=t1, mode=mode, ctx=ctx)
            sink.flush(sync={"from": a, "to": d1, "rows": sink.count})
            msg = f"  ✅ {name}: {sink.count}행 (변경 기록 {sink.written}) {time.time() - started:.0f}초"
            summary.append((name, sink.count))
        except NoScope as e:
            sink.buf = []
            msg = f"  ⚠️  {name}: 권한 없음 — {e}"
            noscope.append(name)
        except Exception as e:
            try:
                sink.flush()        # 받은 만큼은 저장 (upsert라 다음 실행에서 이어서 채워짐)
            except Exception:
                pass
            msg = f"  ❌ {name}: {type(e).__name__}: {str(e)[:200]} (받은 {sink.count}행)"
            failed.append(name)
        print(msg, flush=True)

    if noscope:
        print(f"\n::warning::권한 없음(앱 재승인 필요할 수 있음): {', '.join(noscope)}", flush=True)
    if failed:
        print(f"\n::error::실패한 데이터셋: {', '.join(failed)}", flush=True)
        sys.exit(1)
    print("\n완료", flush=True)


if __name__ == "__main__":
    main()
