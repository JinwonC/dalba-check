"""고객 CS / 반품·환불 API 권한 확인용 읽기 전용 테스트.

- 시트에 아무것도 쓰지 않는다.
- 공개 저장소라 Actions 로그도 공개됨 → 응답 코드·건수만 출력하고
  고객 이름·메시지 내용·주문번호 등은 절대 출력하지 않는다.
- 키/토큰은 기존 tiktok_to_sheets.py 설정을 그대로 재사용 (새 비밀값 없음).
"""
import hashlib
import hmac
import json
import time
from urllib.parse import urlencode, quote

import requests

from tiktok_to_sheets import (VIDEO_APP_KEY as APP_KEY, VIDEO_APP_SECRET as APP_SECRET,
                              VIDEO_ACCESS_TOKEN as ACCESS_TOKEN,
                              VIDEO_REFRESH_TOKEN as REFRESH_TOKEN,
                              VIDEO_SHOP_CIPHER as SHOP_CIPHER)
from token_manager import get_valid_token, handle_token_expired

BASE = "https://open-api.tiktokglobalshop.com"


def _sign(path, params, body=""):
    s = APP_SECRET + path
    for k in sorted(params):
        s += k + str(params[k])
    s += body + APP_SECRET
    return hmac.new(APP_SECRET.encode(), s.encode(), hashlib.sha256).hexdigest()


def call(method, path, query=None, body=None):
    params = {"app_key": APP_KEY, "shop_cipher": SHOP_CIPHER,
              "timestamp": str(int(time.time())), **(query or {})}
    raw = json.dumps(body, separators=(",", ":")) if body is not None else ""
    params["sign"] = _sign(path, params, raw)
    url = BASE + path + "?" + urlencode(params, quote_via=quote)
    for _ in range(2):
        headers = {"content-type": "application/json",
                   "x-tts-access-token": get_valid_token(ACCESS_TOKEN, REFRESH_TOKEN)}
        try:
            if method == "GET":
                d = requests.get(url, headers=headers, timeout=30).json()
            else:
                d = requests.post(url, headers=headers, data=raw, timeout=30).json()
        except Exception as e:
            return {"code": "EXC", "message": type(e).__name__}
        if d.get("code") == 105002 and handle_token_expired(REFRESH_TOKEN):
            continue
        return d
    return d


def report(label, d, list_key=None):
    code = d.get("code")
    msg = str(d.get("message") or "")[:90]
    extra = ""
    if code == 0 and list_key:
        items = (d.get("data") or {}).get(list_key) or []
        total = (d.get("data") or {}).get("total_count")
        extra = f" | 이번 페이지 {len(items)}건" + (f" / 전체 {total}건" if total is not None else "")
    status = "✅ 권한 있음" if code == 0 else "❌"
    print(f"{status} {label}: code={code} msg={msg}{extra}", flush=True)
    return d


def main():
    print("=== 고객 CS API 권한 테스트 (읽기 전용, 내용 미출력) ===")

    # 1) 구매자 대화 목록
    d = report("CS 대화 목록", call("GET", "/customer_service/202309/conversations",
                                    {"page_size": "20", "locale": "en"}), "conversations")
    convs = ((d.get("data") or {}).get("conversations") or []) if d.get("code") == 0 else []
    if convs:
        unread = sum(int(c.get("unread_count") or 0) for c in convs)
        print(f"   최근 대화 {len(convs)}건 중 안 읽은 메시지 합계 {unread}")
        # 2) 대화 1건의 메시지 조회 가능 여부 (건수만)
        cid = convs[0].get("id")
        if cid:
            report("CS 대화 메시지", call("GET", f"/customer_service/202309/conversations/{cid}/messages",
                                          {"page_size": "10", "locale": "en"}), "messages")

    # 3) 상담원 설정
    report("CS 상담원 설정", call("GET", "/customer_service/202309/agents/settings"))

    # 4) 반품·환불 / 취소 요청
    report("반품·환불 목록", call("POST", "/return_refund/202309/returns/search",
                                   {"page_size": "20"}, {}), "return_orders")
    report("취소 요청 목록", call("POST", "/return_refund/202309/cancellations/search",
                                   {"page_size": "20"}, {}), "cancellations")


if __name__ == "__main__":
    main()
