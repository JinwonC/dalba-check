"""TikTok 영상 성과 → Cloudflare D1 (웹 대시보드용 저장소)

구글 시트를 거치지 않는다. TikTok Shop API에서 '하루 단위'로 영상 성과를 받아
Worker(/data/ingest)를 통해 D1에 영상×일자로 저장한다. 사이트는 이걸 기간 합산해서 보여준다.

사용:
  python tiktok_to_d1.py              # LA 기준 최근 7일 (TikTok 수치가 며칠간 보정되므로 매일 다시 덮어씀)
  python tiktok_to_d1.py 30           # 최근 30일
  python tiktok_to_d1.py 2026-06-01 2026-12-07   # 기간 지정 (백필). API는 약 180일 이전을 거부한다.

규칙:
  - 하루치를 '전부' 받은 뒤에만 그 날짜를 교체한다 (reset → 배치 → final).
    중간에 API가 실패하면 그 날짜는 건드리지 않고, 나머지 날짜를 계속 처리한 뒤 실패로 종료.
  - 비밀값: 앱 시크릿/토큰은 video_perf_upsert.py 와 같은 곳(token_manager, tokens.json)을 쓴다.
"""
import hashlib
import hmac
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone

import requests

import video_perf_upsert as vp   # 서명·토큰 갱신·API 호출 재사용

WORKER = os.environ.get("DATA_API_URL", "https://dalba-tts-webhook.misojinwon.workers.dev").rstrip("/")
APP_KEY = os.environ.get("TIKTOK_APP_KEY") or vp.VIDEO_APP_KEY
APP_SECRET = os.environ.get("TIKTOK_APP_SECRET") or vp.VIDEO_APP_SECRET
LA_TZ = timezone(timedelta(hours=-8))
BATCH = 400
DEFAULT_DAYS = 7


def _num(x):
    try:
        return float(x or 0)
    except (TypeError, ValueError):
        return 0.0


def to_row(v: dict) -> dict | None:
    vid = str(v.get("id") or "").strip()
    if not vid:
        return None
    return {
        "id": vid,
        "title": v.get("title") or "",
        "username": v.get("username") or "",
        "post_time": v.get("video_post_time") or "",
        "gmv": round(_num((v.get("gmv") or {}).get("amount")), 2),
        "views": int(_num(v.get("views"))),
        "sku_orders": int(_num(v.get("sku_orders"))),
        "units_sold": int(_num(v.get("units_sold") or v.get("items_sold"))),
        "ctr": _num(v.get("click_through_rate")),
        "products": [{"id": str(p.get("id")), "name": p.get("name") or ""}
                     for p in (v.get("products") or []) if isinstance(p, dict) and p.get("id")],
    }


def fetch_day(day: str) -> list[dict] | None:
    """하루(LA) 영상 성과 전체. 실패하면 None (일부만 받은 채 반환하지 않음)."""
    nxt = (datetime.strptime(day, "%Y-%m-%d") + timedelta(days=1)).strftime("%Y-%m-%d")
    rows: dict[str, dict] = {}
    token = None
    pages = 0
    while True:
        q = {"start_date_ge": day, "end_date_lt": nxt, "page_size": "100",
             "account_type": "ALL", "sort_field": "gmv", "sort_order": "DESC",
             **({"page_token": token} if token else {})}
        d = vp.api_get(q)
        for wait in (15, 45, 90):
            if d and not d.get("__range_error__"):
                break
            if d and d.get("__range_error__"):
                print(f"  [{day}] API가 기간을 거부(28001022) — 조회 가능 범위 밖", flush=True)
                return []
            print(f"  [{day}] 페이지 {pages + 1} 실패 — {wait}초 후 재시도", flush=True)
            time.sleep(wait)
            d = vp.api_get(q)
        if not d:
            return None
        if d.get("__range_error__"):
            return []
        for v in d.get("data", {}).get("videos") or []:
            r = to_row(v)
            if r:
                rows[r["id"]] = r   # 같은 영상이 두 페이지에 걸치면 마지막 값
        pages += 1
        nt = d.get("data", {}).get("next_page_token") or None
        if not nt or nt == token:
            break
        token = nt
        time.sleep(0.2)
    return list(rows.values())


def _sign(body: str) -> str:
    return hmac.new(APP_SECRET.encode(), (APP_KEY + body).encode(), hashlib.sha256).hexdigest()


def post(payload: dict):
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    last = None
    for attempt in range(1, 6):
        try:
            r = requests.post(WORKER + "/data/ingest", data=body.encode("utf-8"), timeout=60,
                              headers={"content-type": "application/json", "x-report-sign": _sign(body)})
            if r.status_code == 200:
                return r.json()
            last = f"HTTP {r.status_code} {r.text[:200]}"
            if r.status_code in (400, 401, 404):
                break   # 재시도해도 같은 결과
        except Exception as e:
            last = str(e)
        time.sleep(3 * attempt)
    raise RuntimeError(f"/data/ingest 실패: {last}")


def push_day(day: str, rows: list[dict]):
    """하루치를 교체: 첫 배치 reset, 마지막 배치 final (영상이 0개여도 기록)."""
    n = len(rows)
    chunks = [rows[i:i + BATCH] for i in range(0, n, BATCH)] or [[]]
    for i, part in enumerate(chunks):
        post({"date": day, "reset": i == 0, "final": i == len(chunks) - 1, "total": n, "videos": part})


def days_from_args(argv: list[str]) -> list[str]:
    today = datetime.now(LA_TZ).date()
    if len(argv) >= 2:
        s = datetime.strptime(argv[0], "%Y-%m-%d").date()
        e = datetime.strptime(argv[1], "%Y-%m-%d").date()
    else:
        n = int(argv[0]) if argv and argv[0].isdigit() else DEFAULT_DAYS
        s, e = today - timedelta(days=n), today - timedelta(days=1)
    out = []
    while s <= e:
        out.append(s.strftime("%Y-%m-%d"))
        s += timedelta(days=1)
    return out


def main():
    days = days_from_args(sys.argv[1:])
    if not days:
        print("처리할 날짜 없음")
        return
    print(f"\n=== TikTok 영상 성과 → D1 [{days[0]} ~ {days[-1]}, {len(days)}일] → {WORKER} ===", flush=True)
    failed = []
    # 최근 날짜부터 (백필이 중간에 끊겨도 최신 데이터는 먼저 들어가도록)
    for day in reversed(days):
        rows = fetch_day(day)
        if rows is None:
            print(f"  ❌ {day} 조회 실패 — 이 날짜는 기존 데이터 유지", flush=True)
            failed.append(day)
            continue
        push_day(day, rows)
        gmv = sum(r["gmv"] for r in rows)
        print(f"  ✅ {day}: 영상 {len(rows)}개, GMV ${gmv:,.2f}", flush=True)
    if failed:
        print(f"\n❌ 실패한 날짜 {len(failed)}개: {', '.join(sorted(failed))}", flush=True)
        sys.exit(1)
    print("\n완료", flush=True)


if __name__ == "__main__":
    main()
