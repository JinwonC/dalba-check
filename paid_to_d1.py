"""유/무가 성과 트래킹 (GMV) 탭 → Cloudflare D1 paid_videos (웹 대시보드의 유가 표시·비용).

시트: 1JFq6m2-rvSpiGKQsTpr91Hj-RckHpqFfEl_BLkQI_hs / '유/무가 성과 트래킹 (GMV)'
열: A 핸들, B 회차, C 비용, D PAID/NON_PAID, E 담당자, F 제품, G 날짜, H 영상 URL, I 영상ID, K 콘텐츠 유형
- 영상ID는 I열, 비어 있으면 H열 URL의 /video/숫자 에서 뽑는다.
- 같은 영상이 여러 줄이면 PAID가 하나라도 있으면 유가, 비용은 가장 큰 값.
- 시트는 읽기만 한다.
"""
import re
import sys

import gspread
from google.oauth2.service_account import Credentials

from tiktok_to_d1 import post

SHEET_ID = "1JFq6m2-rvSpiGKQsTpr91Hj-RckHpqFfEl_BLkQI_hs"
TAB = "유/무가 성과 트래킹 (GMV)"
BATCH = 500
VID_RE = re.compile(r"/video/(\d{15,20})")


def _cost(s):
    s = re.sub(r"[^\d.]", "", str(s or ""))
    try:
        return float(s) if s else None
    except ValueError:
        return None


def main():
    creds = Credentials.from_service_account_file(
        "service_account.json", scopes=["https://www.googleapis.com/auth/spreadsheets.readonly"])
    ws = gspread.authorize(creds).open_by_key(SHEET_ID).worksheet(TAB)   # 탭이 없으면 여기서 에러로 멈춤
    values = ws.get("A2:K")
    out = {}
    for row in values:
        row = row + [""] * (11 - len(row))
        vid = re.sub(r"\D", "", str(row[8] or ""))
        if not (15 <= len(vid) <= 20):
            m = VID_RE.search(str(row[7] or ""))
            vid = m.group(1) if m else ""
        if not vid:
            continue
        paid = str(row[3] or "").strip().upper() == "PAID"
        cost = _cost(row[2])
        x = out.get(vid)
        if not x:
            out[vid] = {"id": vid, "paid": paid, "cost": cost, "handle": str(row[0]).strip()[:80],
                        "owner": str(row[4]).strip()[:40], "product": str(row[5]).strip()[:120],
                        "posted_on": str(row[6]).strip()[:20], "round": str(row[1]).strip()[:20],
                        "content_type": str(row[10]).strip()[:60]}
        else:
            x["paid"] = x["paid"] or paid
            if cost is not None and (x["cost"] is None or cost > x["cost"]):
                x["cost"] = cost
    rows = list(out.values())
    n_paid = sum(1 for r in rows if r["paid"])
    print(f"시트 {len(values)}줄 → 영상 {len(rows)}개 (유가 {n_paid}, 비용 있음 {sum(1 for r in rows if r['cost'])})")
    written = 0
    for i in range(0, len(rows), BATCH):
        res = post({"kind": "paid", "videos": rows[i:i + BATCH]})
        written += int(res.get("written", 0))
    print(f"D1 반영 완료 (바뀐 행 {written})")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"실패: {type(e).__name__}: {str(e)[:300]}")
        sys.exit(1)
