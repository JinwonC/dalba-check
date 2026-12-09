# d'Alba TikTok Shop 데이터 적재 — 작업 가이드

TikTok Shop(US/DE) 데이터를 GitHub Actions로 매일 Google Sheets에 적재하는 저장소다.
**작업 브랜치: `claude/bypass-sheets-timeout-8nw21`** (모든 파이썬 스크립트는 이 브랜치에 있다).

## 저장소 구조 (중요)
- **스크립트는 이 브랜치에**, **워크플로우(.github/workflows/*.yml)는 main에** 있어야 실행된다.
  워크플로우는 `actions/checkout`에서 `ref: claude/bypass-sheets-timeout-8nw21`로 이 브랜치의 스크립트를 가져온다.
  → 스크립트 수정: 이 브랜치에 커밋·푸시 / 워크플로우 수정: main에 반영.
- 데일리(`daily_sync.yml`)는 GitHub schedule이 아니라 **cron-job.org가 workflow_dispatch로 매일 08:10 UTC(한국 17:10)에 호출**한다.
- 로컬(클라우드 세션)에는 `service_account.json`, `tokens.json`, `ads_tokens.json`이 없다. 시트 쓰기 테스트는 **워크플로우를 수동 실행하고 로그로 확인**한다. 실행 시간대(08:10~09:10 UTC)에는 같은 시트에 동시에 쓰지 않게 피한다.

## 매일 돌아가는 US 적재 (`daily_sync.yml`, main)
| 순서 | 스크립트 (이 브랜치, 루트 기준) | 시트 > 탭 | 방식 |
|---|---|---|---|
| ① | `tiktok_to_sheets.py` | US 제품별 콘텐츠 트래킹 > 전체 영상성과데이터 | 최근 60일 포스팅 영상 갱신, 신규는 맨 아래 |
| ② | `TEST/SKU별_성과.py` (`TEST/_공통.py` 사용) | US 매출/지표 > (중요, 자동) SKU Order | 최근 4일 재조회, 날짜 단위 교체 |
| ③ | `tiktok_ads.py` | 틱톡샵 광고 대시보드(RAW) > 캠페인 광고성과, 소재별 광고성과 | 최근 4일 조회, 시트에 없는 날짜만 추가 |
| ④ | `tiktok_spark_ads.py` | 같은 시트 > 스파크애즈 | 최근 4일, 없는 날짜만 추가 |
| ⑤ | `video_perf_upsert.py` | US 제품별 콘텐츠 트래킹 > pickdi video list | 평일 90일 / 토요일 full, 행 위치 보존 |
| ⑥ | `paid_tracking.py` | PAID 성과 트래킹 (GMV) 탭 | ⚠️ 현재 매일 실패 (아래 "알려진 문제") |

기타 자동 실행: `video_refresh_weekly.yml`(토 13:00 UTC, 전체 영상성과데이터 165일 갱신), `listing_index.yml`(5분마다, 크리에이터 중복체크 인덱스), `de_cruva_sync.yml`(DE, CRUVA_API_KEY 시크릿 등록 대기).

## TikTok 웹훅 → 슬랙 알림 (`webhook/`, Cloudflare Worker)
- 주소: `https://dalba-tts-webhook.misojinwon.workers.dev` (점검: `/health` — 설정 유무만 표시)
- 배포: Cloudflare Workers Builds가 **이 브랜치의 `webhook/` 폴더**를 자동 배포 (푸시하면 반영). 설정은 `webhook/wrangler.jsonc`.
- 비밀값(`TTS_APP_SECRET`, `SLACK_WEBHOOK_URL`)은 **Cloudflare 대시보드 Secrets에만** 있음. 코드·저장소에 넣지 마라.
- **FBT 입고 알림**: 웹훅 `inbound_order_id` → 입고 상세(계획/입고/불량 수량) 조회해 슬랙 전송 + D1 `fbt_inbound_events`/`fbt_inbound_orders` 기록. 채널: Secret `SLACK_FBT_WEBHOOK_URL`(#미국물류) 있으면 그쪽, 없으면 기본 채널.
- **실시간 슬랙은 끔** (`SKIP_TYPES=1,2,11,12,13,14`). 고객 CS 메시지(14)는 Worker의 D1(`dalba-cs-log`, 배포 시 자동 생성)에 기록만 함.
- **데일리 리포트**: `daily_cs_refund_report.py` + main `daily_cs_refund_report.yml`(매일 00:05 UTC = 09:05 KST, 최근 24시간). 반품·취소는 API 직접 조회, CS는 Worker `/report/cs-log`(앱 시크릿 서명)로 조회, 전송은 `/report/notify` → 슬랙 #orders. Actions 로그엔 건수만.
- TikTok Partner Center > Manage Webhook 구독: 2(Reverse), 6(Deauth), 7(Auth Expire), 11(Cancellation), 12(Return). 슬랙 전송 제외: `SKIP_TYPES=1,2`(2는 11·12와 중복), `SKIP_STATUSES=CANCELLATION_REQUEST_COMPLETE`.
- 서명: HMAC-SHA256(app_secret, app_key + body) = `Authorization` 헤더. 실제 알림으로 확인 완료 → `VERIFY_MODE=enforce`.
- 알림에 주문 상세(상품·금액·취소 사유)를 붙이려면 Secret `TTS_REFRESH_TOKEN` 필요. 구매 경로(크리에이터 영상/라이브)는 **Affiliate Seller 권한이 없어 `105005`** — 권한 추가되면 코드 수정 없이 표시됨.

## 웹 대시보드 (시트 대체): TikTok API → Cloudflare D1 → Vercel
- 흐름: `tiktok_to_d1.py`(이 브랜치) → Worker `/data/ingest`(앱 시크릿 서명) → D1 `dalba-tiktok-data`(바인딩 `DATA`, 배포 시 자동 생성) → Vercel `dalba-tiktok-dashboard`(루트 `dashboard/`)가 `/data/query`로 조회.
- 저장 단위는 **영상 × 일자(LA)**. 사이트가 기간 합산. 하루 약 1만 개 영상.
- 매일: main `daily_sync.yml`의 `tiktok_to_d1.py 7` 단계(최근 7일, 값이 바뀐 행만 기록). 수동·백필: main `tiktok_to_d1.yml`(days 또는 from/to). 하루치를 다 받은 뒤에만 그 날짜를 쓴다.
- **Workers Paid($5/월)로 업그레이드함 (2026-12-08).** 무료 플랜 때는 하루 쓰기 10만 행 한도로 적재·검수 저장이 실패했다(`d1_limit`). 유료는 월 5천만 행 포함.
- 검수·리테이너·재촬영: D1 `reviews`(retainer/reshoot/bad, reshoot_status), `retainers`(stage: candidate→contact→contract→in_progress→done, hold/drop). 화면은 `/review`, `/retainers`, `/reshoot`.
- Vercel 환경변수: `DASHBOARD_PASSWORD`(공용 비밀번호), `DATA_API_URL`, `DATA_API_KEY` = HMAC-SHA256(앱 시크릿, "dashboard-read-v1") hex. **앱 시크릿을 바꾸면 DATA_API_KEY도 다시 계산해서 바꿔야 한다.**
- Vercel 프로젝트는 Git 연결 없이 만들어져 있다 (자동 배포 아님). `dashboard/`를 바꾸면 Vercel에서 재배포한다.
- 용량: 유료 플랜은 DB당 10GB.

## TikTok API 원본 → D1 `api_rows` (`api_to_d1.py`)
- 주문·반품·취소·정산·제휴(주문/샘플/캠페인)·일자별 성과(샵/상품/SKU/라이브)·프로모션·쿠폰·물류·FBT 재고·광고(GMV Max/스파크)를 API 응답 그대로(JSON) 저장한다.
- 테이블: `api_rows(dataset, key, date, data, first_seen, updated_at)` + 실행 기록 `api_sync`. Worker `/data/ingest` `kind:"rows"`로 적재, 값이 바뀐 행만 기록(upsert, 삭제 없음).
- 조회: `/data/query` `op:"datasets"`(현황), `op:"api_rows"`(dataset, from, to, key_prefix, limit≤5000, offset).
- 주문은 고객 개인정보(이메일, 메시지, 닉네임, 배송지 주소 등)를 빼고 `recipient_geo`(주/도시)만 남긴다.
- 매일: main `daily_sync.yml`의 `api_to_d1.py 7` (제휴 주문 35일, 정산·반품·취소 14일 재조회). 수동·백필: main `api_to_d1.yml` (from/to, only/skip).
- **FBT 실시간 동기화**: Worker `syncFbt`가 FBT 웹훅이 올 때마다 + 매시 17분(cron)에 마지막 기록 이후의 `fbt_inventory_records`와 진행 중인 `fbt_inbound_orders` 상세를 다시 받는다 (키·JSON 형식은 `api_to_d1.py`와 동일). 점검: 서명한 POST `/report/fbt-sync`. 갱신 시각은 `api_sync`의 `fbt_live` 행.
- **FBT 입고 주문**: 입고 주문 '목록' API가 없다. `fbt_inbound_orders`는 ① 조회 기간에 재고 변동이 있었던 IBR ② D1에 있는 미완료 IBR(매일 상태 갱신) ③ `fbt_inbound_ids.txt`에 적어 둔 IBR ④ 웹훅으로 들어온 IBR을 받는다. 아직 한 개도 입고되지 않은 새 IBR은 ③·④로만 들어온다. `fbt_inbound_ids.txt`에는 Seller Center 입고 주문 내보내기(2026-12-09)의 미취소 IBR 전체가 들어 있고, D1에 완료로 저장된 번호는 다시 받지 않는다.
- **FBT 입고 지도** (별도 비공개 저장소 `JinwonC/dalba-fbt-map`, Vercel): `/data/query` `op:"fbt_map"` 한 번으로 입고 주문 + 창고 + (IBR × 창고 × 상품) 입고 합계를 받는다. XD 창고로 들어간 IBR도 재고 변동 기록에는 실제로 받은 FC와 IBR 번호가 남아 FC별 배분을 추적할 수 있다.
- `product_source_daily`: 제품×일자 유입별 성과 (`/analytics/202611/shop_products/performance`, 2026-12 신규). key=`{date}|{product_id}`. **셀러 센터 제품 분석 화면(Seller LIVE/Seller video/Creator LIVE/Creator video-attributed GMV)과 같은 값** — 12/6 검증: seller_live $2,253.60, seller_video $2,478.97, total $21,875.90 으로 시트·샵 합계와 일치. data 블록: `seller_live_performance`·`seller_video_performance`·`seller_product_card_performance`(매출=`attributed_gmv`), `affiliate_live_performance`(매출=`live_attributed_gmv`), `affiliate_video_performance`(매출=`attributed_video_gmv`), `search_performance`·`others_performance`(`gmv`), `shop_tab_performance`(`shop_tab_gmv`), `total_performance`(`gmv`, `unique_clicks`, `unique_product_impressions` 등), `product_info`, `lifecycle`. 각 블록에 노출·클릭·순클릭·장바구니·주문·수량. 셀러/제휴 구분은 이 데이터셋을 쓰고, `product_channel_daily.seller_est`(추정)는 쓰지 말 것.
- `sku_source_daily`(key `{date}|{sku_id}`, 202611 SKU 성과), `shop_hourly`(key `{date}|{HH}`, 시간대별 샵 성과 — API가 최근 7일만 허용해 그 전은 백필 불가), `products`(key 제품 ID, 카탈로그·창고별 재고), `finance_unsettled`(key 거래 ID, 미정산 주문 예상 정산액 — 매일 스냅샷이라 `seen_date`가 최신인 행만 현재 미정산), `finance_withdrawals`(key 출금 ID, 출금·정산 입금 내역 전체).
- `live_products`: 우리 계정(공식·마케팅) 라이브 방송×제품 성과 (`/analytics/202512/shop/{live_id}/products_performance`). key=`{live_id}|{product_id}`, date=방송 시작일(LA). data=API 원본(`id`,`name`,`sales.{direct_gmv,items_sold,sku_orders,created_sku_orders,main_orders,customers,avg_price,payment_rate}`,`traffic.{product_impressions,produt_clicks(API 오타 그대로),add_to_cart_count,ctr,click_to_order_rate,gpm}`) + `live_id`,`username`,`start_time`,`end_time`,`title`,`account_type`. 제휴 크리에이터 방송은 API가 빈 목록을 준다. `direct_gmv`는 방송에서 직접 결제된 주문 기준이라 `live_sessions`의 방송 `gmv`보다 작다(12/6 기준 약 79%). 노출·클릭은 방송 합계와 거의 일치. 확인용: `live_products_test.py`.
- `product_channel_daily`: 제품×일자×콘텐츠 유형(VIDEO/LIVE/PRODUCT_CARD). `total`(상품 상세 분석 API) + `affiliate`(제휴 주문 합산) + `seller_est`(= total − affiliate, 추정값·음수 가능). 상품 상세 API 응답 자체에는 셀러/제휴 구분이 없다.
- 2026-12-09 샵 재승인으로 제휴·프로모션 권한(34개 scope) 추가됨. 기존 refresh token도 그대로 유효.
- 권한 없는 API(105005 등)는 경고만 남기고 넘어간다 → 새 권한이 토큰에 없으면 앱 재승인 후 `TOKENS_JSON` 갱신 필요.

## 반드시 지킬 규칙 (모두 실제 사고에서 나온 것)
1. **행 위치 보존**: 영상 탭(pickdi video list, 전체 영상성과데이터)은 재정렬하지 않는다. 기존 행은 제자리 갱신, 신규는 맨 아래에만 추가. API가 주지 않는 수동 열(평가, 메모 등)은 보존한다.
2. **최근 4일 재조회**: SKU·광고는 LA 새벽 기준 전날 데이터가 아직 비어 있을 수 있다. 빈 응답인 날은 기존 데이터를 지우지 않는다.
3. **빠진 날짜만 추가**: 광고 탭은 25만 행 이상이라 전체 재작성 금지. 이미 있는 날짜는 건너뛴다.
4. **날짜 정규화**: 시트 서식에 따라 `2026-10-14`가 `2026. 10. 14`로 보인다. 날짜 비교는 `_norm_date`로 정규화해서 한다.
5. **탭 자동 생성 금지**: 탭이 없으면 에러로 멈춘다. 사용자가 탭 이름을 바꾸면 스크립트의 탭 이름 상수도 바꾼다.
6. **19자리 ID는 텍스트로**: Video ID·상품ID·SKU ID는 `'` 접두로 써야 뒷자리가 안 깨진다.
7. **날짜 기준은 LA 시간**이다.

## 하지 말 것
- `handoff/dalba-us-sync/`는 **다른 저장소로 옮길 때 쓰는 패키지**다 (비밀값을 환경변수로 받게 바꾼 버전). 지금 돌고 있는 루트 스크립트를 이걸로 바꾸지 마라. 이 저장소에는 `TIKTOK_APP_KEY / TIKTOK_APP_SECRET / TIKTOK_SHOP_CIPHER` 시크릿이 없어서 데일리가 멈춘다.
- **공개 저장소다.** Actions 로그도 공개되므로 비밀값·토큰을 로그에 출력하지 마라. 새 비밀값을 코드에 넣지 마라.
- 사용자에게 확인 없이 탭을 지우거나 데이터를 대량 삭제하지 마라 (지우기 전에 백업, 예: `data/backup/`).

## 알려진 문제
- **PAID 트래킹 실패**: `paid_tracking.py`가 `PAID 성과 트래킹 (GMV)` 탭을 못 찾는다 (사용자가 탭 이름을 바꾼 것으로 보임). 새 탭 이름을 사용자에게 받아 `DST_TAB`을 바꾸면 해결된다. 원본 탭은 이미 `소재별 광고성과`로 맞춰 뒀다. 그래서 데일리가 매일 failure로 끝나지만 다른 스텝은 정상이다.
- **SKU 스크립트(`TEST/SKU별_성과.py`)에는 아직 날짜 정규화·탭 자동생성 금지가 없다.** `handoff/dalba-us-sync/sku_perf.py`에 적용된 방식대로 옮기면 된다.
- **보안**: `TEST/_공통.py`, `token_manager.py`, `video_perf_upsert.py` 등에 TikTok Shop 앱 시크릿·토큰이 평문으로 있다 (공개 저장소). 사용자에게 앱 시크릿 재발급과 시크릿 분리를 권장해 둔 상태다.
- **재무 탭**(Order/Transaction/Price Detail)과 **라이브 성과**는 자동화돼 있지 않다 (수동 워크플로우만 있음).
- 영상 분석 API는 약 180일 이전 조회를 거부한다 (`28001022`). 그보다 오래된 영상은 갱신 불가.

## 참고 문서
- `handoff/dalba-us-sync/HANDOFF.md`: 영상·SKU·광고 적재의 상세 동작과 시트 ID
- `.claude/skills/video-grading/SKILL.md`: 크리에이터 영상 GOOD/OK/BAD 평가 기준

## 3PL(한진) 재고 → D1
- 구글 시트 "2026년 미국 DOS"의 `HANJIN inv` 탭(한진 창고 재고)과 `매칭 코드` 탭(바코드 ↔ 국내 코드)을 `api_to_d1.py`의 `code_map`, `hanjin_inventory` 데이터셋으로 D1에 넣는다. 조회는 Worker op `hanjin_stock`(가장 최근 날짜).
- 매일 `daily_sync.yml`의 `api_to_d1.py`가 함께 읽는다. **서비스 계정에 그 시트 보기 권한이 없으면 경고만 내고 넘어간다**(다른 데이터셋은 그대로 적재).
- 보험용 가짜 품목(`ROUTEINS…`)은 뺀다. `Product Sku`의 `-OY`/`-MKT` 꼬리표는 떼고 바코드로 맞춘다. 한 바코드에 국내 코드가 여럿이면 US로 끝나는 코드, 없으면 가장 자주 나온 코드가 대표.
