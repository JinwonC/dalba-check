"""라이브 제품 성과 API 응답 원본 확인용. 사용: python live_products_test.py 2026-12-06
우리 계정(공식·마케팅) 방송 목록을 받고, 방송마다 제품 성과 응답을 그대로 출력한다. 읽기 전용."""
import json
import sys

import api_to_d1 as a

day = sys.argv[1] if len(sys.argv) > 1 else "2026-12-06"
for acct in ("OFFICIAL_ACCOUNTS", "MARKETING_ACCOUNTS", "AFFILIATE_ACCOUNTS"):
    lives = list(a.paged("GET", "/analytics/202509/shop_lives/performance", "live_stream_sessions",
                         {"start_date_ge": day, "end_date_lt": a.next_day(day), "currency": "USD",
                          "account_type": acct}))
    print(f"\n===== {acct}: 방송 {len(lives)}건 =====")
    for lv in lives[:3]:
        d = a.tts("GET", f"/analytics/202512/shop/{lv['id']}/products_performance", {"currency": "USD"})
        ps = d.get("products") or []
        tot = sum(float(((p.get("sales") or {}).get("direct_gmv") or {}).get("amount") or 0) for p in ps)
        print(f"\n--- {lv.get('username')} live_id={lv['id']} 시작(LA)={a.la_date(lv.get('start_time'))} "
              f"방송 gmv={lv['sales_performance']['gmv']['amount']} / 제품 {len(ps)}개 direct_gmv 합={tot:.2f}")
        print(json.dumps(d, ensure_ascii=False, indent=1))
