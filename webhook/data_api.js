/**
 * TikTok 데이터 저장소 API (Cloudflare D1, 바인딩 DATA)
 *
 *  - POST /data/ingest  : GitHub Actions(tiktok_to_d1.py)가 TikTok API에서 받은 영상 성과를 적재
 *                         서명 x-report-sign = HMAC-SHA256(app_secret, app_key + body)  (/report/* 와 동일)
 *  - POST /data/query   : Vercel 대시보드가 조회 (읽기 전용)
 *                         헤더 x-dash-key = HMAC-SHA256(app_secret, "dashboard-read-v1")
 *                         → Vercel에는 앱 시크릿이 아니라 이 파생 키만 둔다. 시크릿을 바꾸면 키도 다시 계산.
 *
 * 저장 단위: 영상 × 일자(마켓 현지 날짜). 사이트에서 어떤 기간이든 합산해서 보여준다.
 *
 * 마켓(국가): 요청 body.market 으로 고른다 (없으면 US). 마켓마다 D1 DB가 따로 있고 구조는 같다.
 *   새 국가 추가 = wrangler.jsonc 에 D1 바인딩 추가 + 아래 MARKETS 에 한 줄.
 */

// 마켓 코드 → D1 바인딩 이름
const MARKETS = { US: "DATA", UK: "DATA_UK", DE: "DATA_DE" };
function marketOf(body) {
  const m = String((body && body.market) || "US").toUpperCase();
  return MARKETS[m] ? m : null;
}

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

const json = (o, status = 200) => new Response(JSON.stringify(o), {
  status, headers: { "content-type": "application/json" } });

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS videos (
     video_id TEXT PRIMARY KEY, title TEXT, username TEXT, post_time TEXT, updated_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS video_daily (
     date TEXT NOT NULL, video_id TEXT NOT NULL,
     gmv REAL, views INTEGER, sku_orders INTEGER, units_sold INTEGER, ctr REAL,
     PRIMARY KEY (date, video_id))`,
  "CREATE INDEX IF NOT EXISTS idx_vd_video ON video_daily(video_id)",
  `CREATE TABLE IF NOT EXISTS products (product_id TEXT PRIMARY KEY, name TEXT)`,
  `CREATE TABLE IF NOT EXISTS video_products (
     video_id TEXT NOT NULL, product_id TEXT NOT NULL, PRIMARY KEY (video_id, product_id))`,
  "CREATE INDEX IF NOT EXISTS idx_vp_product ON video_products(product_id)",
  `CREATE TABLE IF NOT EXISTS sync_log (date TEXT PRIMARY KEY, videos INTEGER, synced_at INTEGER)`,
  "CREATE INDEX IF NOT EXISTS idx_videos_post ON videos(post_time)",
  // 유/무가: 시트 '유/무가 성과 트래킹 (GMV)'에서 (paid_to_d1.py)
  `CREATE TABLE IF NOT EXISTS paid_videos (
     video_id TEXT PRIMARY KEY, paid INTEGER, cost REAL, handle TEXT, owner TEXT, product TEXT,
     posted_on TEXT, round TEXT, content_type TEXT, updated_at INTEGER)`,
  // 매니저 검수: 영상별 판단 (retainer=리테이너 후보, reshoot=재촬영 유도)
  `CREATE TABLE IF NOT EXISTS reviews (
     video_id TEXT PRIMARY KEY, retainer INTEGER DEFAULT 0, reshoot INTEGER DEFAULT 0,
     note TEXT, reviewer TEXT, updated_at INTEGER)`,
  // 리테이너 계약 진행: candidate → contact → contract → in_progress → done (+ hold, drop)
  `CREATE TABLE IF NOT EXISTS retainers (
     id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL, video_id TEXT, product_id TEXT,
     stage TEXT NOT NULL DEFAULT 'candidate', contacted_on TEXT, existing INTEGER DEFAULT 0,
     owner TEXT, note TEXT, created_by TEXT, created_at INTEGER, updated_at INTEGER)`,
  "CREATE INDEX IF NOT EXISTS idx_ret_user ON retainers(username)",
  // TikTok Shop / Ads API 원본 저장소 (api_to_d1.py). 데이터셋별 키 하나에 API 응답(JSON 문자열) 한 건.
  //  date = 그 행의 기준일(LA, 주문이면 생성일). 스냅샷(재고·캠페인 등)은 date가 비어 있을 수 있음
  `CREATE TABLE IF NOT EXISTS api_rows (
     dataset TEXT NOT NULL, key TEXT NOT NULL, date TEXT, data TEXT,
     first_seen INTEGER, updated_at INTEGER, PRIMARY KEY (dataset, key))`,
  "CREATE INDEX IF NOT EXISTS idx_api_rows_date ON api_rows(dataset, date)",
  `CREATE TABLE IF NOT EXISTS api_sync (
     dataset TEXT PRIMARY KEY, date_from TEXT, date_to TEXT, rows INTEGER, synced_at INTEGER)`,
];

const STAGES = ["candidate", "contact", "contract", "in_progress", "done", "hold", "drop"];
const CLOSED = ["done", "drop"];

const MIGRATIONS = [
  ["bad", "ALTER TABLE reviews ADD COLUMN bad INTEGER DEFAULT 0"],
  // 재촬영 진행: todo(요청 전) → requested(요청함) → done(재촬영 완료) / skip(안 함)
  ["reshoot_status", "ALTER TABLE reviews ADD COLUMN reshoot_status TEXT"],
  ["reshoot_on", "ALTER TABLE reviews ADD COLUMN reshoot_on TEXT"],
  ["product_id", "ALTER TABLE reviews ADD COLUMN product_id TEXT"],
  // 체크한 날짜 (한국시간 YYYY-MM-DD). 체크를 풀면 비움
  ["retainer_at", "ALTER TABLE reviews ADD COLUMN retainer_at TEXT"],
  ["reshoot_at", "ALTER TABLE reviews ADD COLUMN reshoot_at TEXT"],
  ["bad_at", "ALTER TABLE reviews ADD COLUMN bad_at TEXT"],
];
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

// 마켓(DB)별 스키마 준비 상태
const state = {};
const hasAll = (cols) => MIGRATIONS.every(([c]) => cols.has(c));
async function ensureSchema(db, market) {
  const st = state[market] || (state[market] = { ready: false, cols: new Set() });
  if (st.ready) return st.cols;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  // 나중에 추가한 열: 없는 것만 추가. 실패하면(무료 한도 초과 등) ready로 두지 않고 다음 요청에서 다시 시도
  const cols = new Set(((await db.prepare("PRAGMA table_info(reviews)").all()).results || []).map((c) => c.name));
  let ok = true;
  for (const [col, sql] of MIGRATIONS) {
    if (cols.has(col)) continue;
    try { await db.prepare(sql).run(); cols.add(col); }
    catch (e) { ok = false; console.log("migration fail", col, e.message); }
  }
  st.cols = cols;
  st.ready = ok;
  return cols;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// ───────── 적재 ─────────
// body: { date, reset, final, total, videos: [{id,title,username,post_time,gmv,views,sku_orders,units_sold,ctr,products:[{id,name}]}] }
//  reset=true  : 그 날짜 기존 행을 먼저 지움 (하루치를 다 받은 뒤 첫 배치에만)
//  final=true  : 마지막 배치 → sync_log에 완료 기록
async function ingestPaid(db, body) {
  const rows = Array.isArray(body.videos) ? body.videos.filter((v) => v && /^\d{15,20}$/.test(String(v.id))) : [];
  if (!rows.length) return json({ ok: true, written: 0 });
  const r = await db.prepare(`INSERT INTO paid_videos (video_id, paid, cost, handle, owner, product, posted_on, round, content_type, updated_at)
    SELECT json_extract(value,'$.id'), CASE WHEN json_extract(value,'$.paid') THEN 1 ELSE 0 END, json_extract(value,'$.cost'),
      json_extract(value,'$.handle'), json_extract(value,'$.owner'), json_extract(value,'$.product'),
      json_extract(value,'$.posted_on'), json_extract(value,'$.round'), json_extract(value,'$.content_type'), ?2
    FROM json_each(?1) WHERE true
    ON CONFLICT(video_id) DO UPDATE SET paid = excluded.paid, cost = excluded.cost, handle = excluded.handle,
      owner = excluded.owner, product = excluded.product, posted_on = excluded.posted_on, round = excluded.round,
      content_type = excluded.content_type, updated_at = excluded.updated_at
    WHERE paid_videos.paid IS NOT excluded.paid OR paid_videos.cost IS NOT excluded.cost OR paid_videos.owner IS NOT excluded.owner
      OR paid_videos.product IS NOT excluded.product OR paid_videos.content_type IS NOT excluded.content_type
      OR paid_videos.handle IS NOT excluded.handle OR paid_videos.posted_on IS NOT excluded.posted_on OR paid_videos.round IS NOT excluded.round`)
    .bind(JSON.stringify(rows), Math.floor(Date.now() / 1000)).run();
  return json({ ok: true, written: r.meta?.changes ?? 0 });
}

// body: { kind:"rows", dataset, rows:[{k, d, j}], sync?:{from,to,rows} }
//  k = 데이터셋 안에서 고유한 키, d = 기준일(YYYY-MM-DD, 없으면 null), j = API 원본 JSON 문자열
//  값이 바뀐 행만 쓴다. d가 null이면 기존 date를 유지한다.
const DATASET_RE = /^[a-z0-9_]{1,40}$/;
async function ingestRows(db, body) {
  const dataset = String(body.dataset || "");
  if (!DATASET_RE.test(dataset)) return json({ error: "bad_dataset" }, 400);
  const rows = (Array.isArray(body.rows) ? body.rows : [])
    .filter((r) => r && typeof r.k === "string" && r.k && r.k.length <= 300 && typeof r.j === "string")
    .map((r) => ({ k: r.k, d: DATE_RE.test(String(r.d || "")) ? r.d : null, j: r.j }));
  const now = Math.floor(Date.now() / 1000);
  const st = [];
  if (rows.length) {
    st.push(db.prepare(`INSERT INTO api_rows (dataset, key, date, data, first_seen, updated_at)
      SELECT ?1, json_extract(value,'$.k'), json_extract(value,'$.d'), json_extract(value,'$.j'), ?3, ?3
      FROM json_each(?2) WHERE true
      ON CONFLICT(dataset, key) DO UPDATE SET date = COALESCE(excluded.date, api_rows.date),
        data = excluded.data, updated_at = excluded.updated_at
      WHERE api_rows.data IS NOT excluded.data
        OR (excluded.date IS NOT NULL AND api_rows.date IS NOT excluded.date)`)
      .bind(dataset, JSON.stringify(rows), now));
  }
  const sy = body.sync;
  if (sy && typeof sy === "object") {
    st.push(db.prepare(`INSERT OR REPLACE INTO api_sync (dataset, date_from, date_to, rows, synced_at)
      VALUES (?,?,?,?,?)`).bind(dataset, clip(sy.from, 10), clip(sy.to, 10), Number(sy.rows || 0), now));
  }
  if (!st.length) return json({ ok: true, written: 0 });
  const res = await db.batch(st);
  return json({ ok: true, written: res[0]?.meta?.changes ?? 0 });
}

async function ingest(db, body) {
  if (body.kind === "paid") return ingestPaid(db, body);
  if (body.kind === "rows") return ingestRows(db, body);
  const date = String(body.date || "");
  if (!DATE_RE.test(date)) return json({ error: "bad_date" }, 400);
  const videos = Array.isArray(body.videos) ? body.videos : [];
  const vp = [];
  const prods = new Map();
  for (const v of videos) {
    for (const p of v.products || []) {
      if (!p || !p.id) continue;
      vp.push({ v: String(v.id), p: String(p.id) });
      if (p.name) prods.set(String(p.id), String(p.name));
    }
  }
  const vj = JSON.stringify(videos);
  const now = Math.floor(Date.now() / 1000);
  const st = [];
  // 무료 플랜 쓰기 한도(하루 10만 행) 때문에 값이 바뀐 행만 쓴다 (지우고 다시 넣지 않음)
  if (videos.length) {
    st.push(db.prepare(`INSERT INTO video_daily
        (date, video_id, gmv, views, sku_orders, units_sold, ctr)
      SELECT ?1, json_extract(value,'$.id'), json_extract(value,'$.gmv'), json_extract(value,'$.views'),
             json_extract(value,'$.sku_orders'), json_extract(value,'$.units_sold'), json_extract(value,'$.ctr')
      FROM json_each(?2) WHERE true
      ON CONFLICT(date, video_id) DO UPDATE SET gmv = excluded.gmv, views = excluded.views,
        sku_orders = excluded.sku_orders, units_sold = excluded.units_sold, ctr = excluded.ctr
      WHERE video_daily.gmv IS NOT excluded.gmv OR video_daily.views IS NOT excluded.views
        OR video_daily.sku_orders IS NOT excluded.sku_orders OR video_daily.units_sold IS NOT excluded.units_sold
        OR video_daily.ctr IS NOT excluded.ctr`).bind(date, vj));
    st.push(db.prepare(`INSERT INTO videos (video_id, title, username, post_time, updated_at)
      SELECT json_extract(value,'$.id'), json_extract(value,'$.title'), json_extract(value,'$.username'),
             json_extract(value,'$.post_time'), ?2
      FROM json_each(?1) WHERE true
      ON CONFLICT(video_id) DO UPDATE SET
        title = COALESCE(NULLIF(excluded.title,''), videos.title),
        username = COALESCE(NULLIF(excluded.username,''), videos.username),
        post_time = COALESCE(NULLIF(excluded.post_time,''), videos.post_time),
        updated_at = excluded.updated_at
      WHERE (excluded.title <> '' AND excluded.title IS NOT videos.title)
        OR (excluded.username <> '' AND excluded.username IS NOT videos.username)
        OR (excluded.post_time <> '' AND excluded.post_time IS NOT videos.post_time)`).bind(vj, now));
  }
  if (vp.length) {
    st.push(db.prepare(`INSERT OR IGNORE INTO video_products (video_id, product_id)
      SELECT json_extract(value,'$.v'), json_extract(value,'$.p') FROM json_each(?1)`)
      .bind(JSON.stringify(vp)));
  }
  if (prods.size) {
    st.push(db.prepare(`INSERT INTO products (product_id, name)
      SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]') FROM json_each(?1) WHERE true
      ON CONFLICT(product_id) DO UPDATE SET name = excluded.name WHERE products.name IS NOT excluded.name`)
      .bind(JSON.stringify([...prods.entries()])));
  }
  if (body.final) {
    st.push(db.prepare("INSERT OR REPLACE INTO sync_log (date, videos, synced_at) VALUES (?,?,?)")
      .bind(date, Number(body.total || 0), now));
  }
  if (st.length) await db.batch(st);
  return json({ ok: true, date, videos: videos.length });
}

// ───────── 조회 ─────────
function range(body) {
  const from = String(body.from || ""), to = String(body.to || "");
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return null;
  return { from, to };
}

// 제품 필터: 그 제품이 붙은 영상만
function productClause(body, alias = "d") {
  return body.product
    ? { sql: ` AND ${alias}.video_id IN (SELECT video_id FROM video_products WHERE product_id = ?)`,
        args: [String(body.product)] }
    : { sql: "", args: [] };
}

const SORTS = {
  gmv: "gmv DESC", views: "views DESC", sku_orders: "sku_orders DESC", units_sold: "units_sold DESC",
  ctr: "ctr DESC", post_time: "v.post_time DESC", gpm: "gpm DESC",
};


function nextDay(s) {
  const d = new Date(s + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const clip = (v, n = 1000) => (v == null ? null : String(v).slice(0, n));

// 검수 저장. 리테이너 후보로 체크하면, 그 크리에이터에게 진행 중인 리테이너가 없을 때 'candidate'로 자동 등록
async function reviewSet(db, body, cols) {
  if (!hasAll(cols)) return json({ error: "d1_limit", detail: "migration pending" }, 503);
  const vid = String(body.video_id || "");
  if (!vid) return json({ error: "no_video" }, 400);
  const now = Math.floor(Date.now() / 1000);
  const retainer = body.retainer ? 1 : 0, reshoot = body.reshoot ? 1 : 0, bad = body.bad ? 1 : 0;
  const day = kstToday();
  const at = (f) => (f ? day : null);
  // 이미 체크돼 있던 항목은 처음 체크한 날짜를 유지
  const saved = await db.prepare(`INSERT INTO reviews (video_id, retainer, reshoot, bad, note, reviewer, product_id, updated_at,
        retainer_at, reshoot_at, bad_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(video_id) DO UPDATE SET retainer=excluded.retainer,
      reshoot=excluded.reshoot, bad=excluded.bad, note=excluded.note, reviewer=excluded.reviewer,
      product_id=COALESCE(excluded.product_id, reviews.product_id), updated_at=excluded.updated_at,
      retainer_at = CASE WHEN excluded.retainer = 1 THEN COALESCE(reviews.retainer_at, excluded.retainer_at) END,
      reshoot_at = CASE WHEN excluded.reshoot = 1 THEN COALESCE(reviews.reshoot_at, excluded.reshoot_at) END,
      bad_at = CASE WHEN excluded.bad = 1 THEN COALESCE(reviews.bad_at, excluded.bad_at) END
      RETURNING retainer_at, reshoot_at, bad_at`)
    .bind(vid, retainer, reshoot, bad, clip(body.note), clip(body.reviewer, 60), clip(body.product_id, 40), now,
      at(retainer), at(reshoot), at(bad)).first();
  let created = null;
  if (retainer) {
    const v = await db.prepare("SELECT username FROM videos WHERE video_id = ?").bind(vid).first();
    const user = v && v.username;
    if (user) {
      const open = await db.prepare(`SELECT id FROM retainers WHERE username = ? AND stage NOT IN ('done','drop') LIMIT 1`)
        .bind(user).first();
      if (!open) {
        const r = await db.prepare(`INSERT INTO retainers (username, video_id, product_id, stage, owner, created_by, created_at, updated_at)
            VALUES (?,?,?,?,?,?,?,?)`)
          .bind(user, vid, clip(body.product_id, 40), "candidate", clip(body.reviewer, 60), clip(body.reviewer, 60), now, now).run();
        created = r.meta?.last_row_id ?? true;
      }
    }
  }
  return json({ ok: true, created, ...(saved || {}) });
}

async function retainerSave(db, body) {
  const now = Math.floor(Date.now() / 1000);
  const stage = STAGES.includes(body.stage) ? body.stage : "candidate";
  if (body.id) {
    await db.prepare(`UPDATE retainers SET stage=?, contacted_on=?, existing=?, owner=?, note=?, updated_at=? WHERE id=?`)
      .bind(stage, clip(body.contacted_on, 10), body.existing ? 1 : 0, clip(body.owner, 60), clip(body.note), now,
        Number(body.id)).run();
    return json({ ok: true, id: Number(body.id) });
  }
  const user = String(body.username || "").replace(/^@/, "").trim();
  if (!user) return json({ error: "no_username" }, 400);
  const r = await db.prepare(`INSERT INTO retainers (username, video_id, product_id, stage, contacted_on, existing, owner, note,
      created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(user, clip(body.video_id, 40), clip(body.product_id, 40), stage, clip(body.contacted_on, 10),
      body.existing ? 1 : 0, clip(body.owner, 60), clip(body.note), clip(body.created_by, 60), now, now).run();
  return json({ ok: true, id: r.meta?.last_row_id });
}

async function query(db, body, cols) {
  const op = String(body.op || "");
  if (op === "meta") {
    const r = await db.prepare(`SELECT MIN(date) AS first, MAX(date) AS last, COUNT(*) AS days,
        MAX(synced_at) AS synced_at FROM sync_log`).first();
    const n = await db.prepare("SELECT COUNT(*) AS n FROM videos").first();
    return json({ ...r, videos: n ? n.n : 0 });
  }
  if (op === "products") {
    const r = await db.prepare(`SELECT p.product_id, p.name, COUNT(vp.video_id) AS videos
        FROM products p LEFT JOIN video_products vp ON vp.product_id = p.product_id
        GROUP BY p.product_id ORDER BY videos DESC LIMIT 500`).all();
    return json({ rows: r.results || [] });
  }
  if (op === "review_set") return reviewSet(db, body, cols);
  // API 원본 저장소: 데이터셋 목록·현황
  if (op === "datasets") {
    const r = await db.prepare(`SELECT a.dataset, COUNT(*) AS rows, MIN(a.date) AS first, MAX(a.date) AS last,
        MAX(a.updated_at) AS updated_at, s.date_from, s.date_to, s.synced_at
      FROM api_rows a LEFT JOIN api_sync s ON s.dataset = a.dataset
      GROUP BY a.dataset ORDER BY a.dataset`).all();
    return json({ rows: r.results || [] });
  }
  // API 원본 저장소: 한 데이터셋의 행 (기간·키 접두어로 거르기, 최대 5000행씩)
  if (op === "api_rows") {
    const dataset = String(body.dataset || "");
    if (!DATASET_RE.test(dataset)) return json({ error: "bad_dataset" }, 400);
    const where = ["dataset = ?"], args = [dataset];
    if (DATE_RE.test(String(body.from || ""))) { where.push("date >= ?"); args.push(body.from); }
    if (DATE_RE.test(String(body.to || ""))) { where.push("date <= ?"); args.push(body.to); }
    if (body.key_prefix) { where.push("key >= ? AND key < ?"); args.push(String(body.key_prefix), String(body.key_prefix) + "\uffff"); }
    const limit = Math.min(Math.max(parseInt(body.limit, 10) || 1000, 1), 5000);
    const offset = Math.max(parseInt(body.offset, 10) || 0, 0);
    const r = await db.prepare(`SELECT key, date, data, updated_at FROM api_rows WHERE ${where.join(" AND ")}
      ORDER BY date, key LIMIT ? OFFSET ?`).bind(...args, limit, offset).all();
    const rows = (r.results || []).map((x) => {
      let data = null;
      try { data = JSON.parse(x.data); } catch { data = x.data; }
      return { key: x.key, date: x.date, updated_at: x.updated_at, data };
    });
    return json({ rows, next_offset: rows.length === limit ? offset + limit : null });
  }
  // FBT 입고 지도: 입고 주문(IBR) + 창고 + 재고 변동 중 입고분만 (IBR × 창고 × 상품) 합산. 읽기 전용.
  // 3PL(한진) 재고: 가장 최근 날짜의 스냅샷. 국내 코드는 적재할 때 바코드로 맞춰 행에 넣어 둔다.
  if (op === "hanjin_stock") {
    const r = await db.prepare(`SELECT data, date FROM api_rows WHERE dataset = 'hanjin_inventory'
        AND date = (SELECT MAX(date) FROM api_rows WHERE dataset = 'hanjin_inventory') ORDER BY key`).all();
    const sync = await db.prepare("SELECT synced_at AS t FROM api_sync WHERE dataset = 'hanjin_inventory'").first();
    const rows = (r.results || []).map((x) => { try { return JSON.parse(x.data); } catch { return null; } }).filter(Boolean);
    // 틱톡샵 상품 이미지: 판매자 SKU가 바코드면 그대로, 아니면 FBT 상품의 SKU ID → 바코드(reference_code)로 잇는다
    const images = {}, bySku = {};
    const im = await db.prepare("SELECT data FROM api_rows WHERE dataset = 'product_images'").all();
    for (const x of im.results || []) {
      let p; try { p = JSON.parse(x.data); } catch { continue; }
      if (!p || !p.image) continue;
      bySku[p.sku_id] = p.image;
      const ss = String(p.seller_sku || "").trim();
      if (ss && !images[ss]) images[ss] = p.image;
    }
    const fi = await db.prepare(`SELECT data FROM api_rows WHERE dataset = 'fbt_inventory'
        AND date = (SELECT MAX(date) FROM api_rows WHERE dataset = 'fbt_inventory')`).all();
    for (const x of fi.results || []) {
      let g; try { g = (JSON.parse(x.data) || {}).goods; } catch { continue; }
      const ref = g && String(g.reference_code || "").trim();
      if (!ref || images[ref]) continue;
      const hit = (g.skus || []).map((k) => bySku[k.id]).find(Boolean);
      if (hit) images[ref] = hit;
    }
    return json({ rows, images, date: ((r.results || [])[0] || {}).date || null, synced_at: (sync && sync.t) || null });
  }
  if (op === "fbt_map") {
    const parse = (x) => { try { return JSON.parse(x.data); } catch { return null; } };
    const [o, w, r, ...rest] = await db.batch([
      db.prepare("SELECT data, updated_at FROM api_rows WHERE dataset = 'fbt_inbound_orders' ORDER BY date, key"),
      db.prepare("SELECT data FROM api_rows WHERE dataset = 'fbt_warehouses' ORDER BY key"),
      // 키 = create_time|창고|상품|주문ID|수량 → 입고 주문(IBR) 행만 골라 JSON을 푼다
      db.prepare(`SELECT json_extract(data, '$.order.id') AS ibr, json_extract(data, '$.fbt_warehouse_id') AS wh,
          json_extract(data, '$.goods.id') AS goods, json_extract(data, '$.inventory_goods_type') AS kind,
          SUM(json_extract(data, '$.changed_quantity')) AS qty,
          MIN(json_extract(data, '$.create_time')) AS first_at, MAX(json_extract(data, '$.create_time')) AS last_at
        FROM api_rows WHERE dataset = 'fbt_inventory_records' AND key LIKE '%|IBR%'
        GROUP BY 1, 2, 3, 4`),
      // 현재 재고: 가장 최근 날짜의 스냅샷을 상품별로 합친다 (창고 전체 합)
      db.prepare(`SELECT json_extract(data, '$.goods.id') AS goods, MAX(json_extract(data, '$.goods.name')) AS name,
          MAX(json_extract(data, '$.goods.reference_code')) AS code,
          SUM(json_extract(data, '$.on_hand_detail.available_quantity')) AS available,
          SUM(json_extract(data, '$.on_hand_detail.reserved_quantity')) AS reserved,
          SUM(json_extract(data, '$.on_hand_detail.unfulfillable_quantity')) AS unfulfillable,
          SUM(json_extract(data, '$.in_transit_quantity')) AS in_transit, MAX(date) AS date
        FROM api_rows WHERE dataset = 'fbt_inventory'
          AND date = (SELECT MAX(date) FROM api_rows WHERE dataset = 'fbt_inventory') GROUP BY 1`),
      // 판매 속도: 최근 15일의 출고(주문) 수량을 상품×날짜로
      db.prepare(`SELECT json_extract(data, '$.goods.id') AS goods, date, -SUM(json_extract(data, '$.changed_quantity')) AS qty
        FROM api_rows WHERE dataset = 'fbt_inventory_records' AND date >= date('now', '-16 days')
          AND json_extract(data, '$.order.type') = 'CONSIGN_ORDER' GROUP BY 1, 2`),
      db.prepare("SELECT MAX(synced_at) AS t FROM api_sync WHERE dataset IN ('fbt_inventory', 'fbt_inventory_live')"),
    ]);
    const [inv, sold, invSync] = rest;
    const orders = (o.results || []).map((x) => {
      const d = parse(x);
      if (!d) return null;
      const carriers = d.carriers || [];          // 송장번호 수백 개는 빼고 택배사·개수만
      return { ...d, carriers: undefined, carrier_names: [...new Set(carriers.map((c) => c.carrier_name).filter(Boolean))],
        tracking_count: carriers.length, updated_at: x.updated_at };
    }).filter(Boolean);
    const sync = await db.prepare("SELECT MAX(synced_at) AS t FROM api_sync WHERE dataset LIKE 'fbt_%'").first();
    return json({ orders, warehouses: (w.results || []).map(parse).filter(Boolean), receipts: r.results || [],
      inventory: inv.results || [], sales: sold.results || [],
      inventory_synced_at: ((invSync.results || [])[0] || {}).t || null,
      synced_at: (sync && sync.t) || null });
  }
  if (op === "retainers") {
    const r = await db.prepare(`SELECT t.*, v.title AS video_title, p.name AS product_name,
        (SELECT ROUND(SUM(gmv),2) FROM video_daily d WHERE d.video_id = t.video_id) AS gmv,
        (SELECT SUM(views) FROM video_daily d WHERE d.video_id = t.video_id) AS views
      FROM retainers t LEFT JOIN videos v ON v.video_id = t.video_id
      LEFT JOIN products p ON p.product_id = t.product_id
      ORDER BY t.updated_at DESC LIMIT 2000`).all();
    return json({ rows: r.results || [], stages: STAGES });
  }
  if (op === "retainer_save") return retainerSave(db, body);
  if ((op === "flagged" || op === "reshoot_save") && !hasAll(cols)) {
    return op === "flagged" ? json({ rows: [] }) : json({ error: "d1_limit", detail: "migration pending" }, 503);
  }
  if (op === "flagged") {
    // 재촬영 유도(kind=reshoot) 또는 BAD(kind=bad)로 체크된 영상
    const col = body.kind === "bad" ? "bad" : "reshoot";
    const r = await db.prepare(`SELECT rv.*, v.title, v.username, v.post_time,
        COALESCE(rv.product_id, (SELECT product_id FROM video_products vp WHERE vp.video_id = rv.video_id LIMIT 1)) AS pid,
        (SELECT name FROM products p WHERE p.product_id = COALESCE(rv.product_id,
           (SELECT product_id FROM video_products vp WHERE vp.video_id = rv.video_id LIMIT 1))) AS product_name,
        (SELECT ROUND(SUM(gmv),2) FROM video_daily d WHERE d.video_id = rv.video_id) AS gmv,
        (SELECT SUM(views) FROM video_daily d WHERE d.video_id = rv.video_id) AS views,
        pv.paid, pv.cost
      FROM reviews rv LEFT JOIN videos v ON v.video_id = rv.video_id
      LEFT JOIN paid_videos pv ON pv.video_id = rv.video_id
      WHERE rv.${col} = 1 ORDER BY rv.updated_at DESC LIMIT 2000`).all();
    return json({ rows: r.results || [] });
  }
  if (op === "reshoot_save") {
    const st = ["todo", "requested", "done", "skip"].includes(body.reshoot_status) ? body.reshoot_status : "todo";
    await db.prepare("UPDATE reviews SET reshoot_status = ?, reshoot_on = ?, note = COALESCE(?, note) WHERE video_id = ?")
      .bind(st, clip(body.reshoot_on, 10), body.note == null ? null : clip(body.note), String(body.video_id || "")).run();
    return json({ ok: true });
  }
  // 크리에이터 평가: 체크(리테이너/재촬영/BAD)나 메모가 있는 검수 기록 전부. 화면에서 크리에이터별로 합산
  if (op === "creator_eval") {
    if (!hasAll(cols)) return json({ rows: [], retainers: [] });
    const r = await db.prepare(`SELECT rv.video_id, v.username, v.title, v.post_time, rv.product_id, p.name AS product_name,
        rv.retainer, rv.reshoot, rv.bad, rv.note, rv.reviewer, rv.updated_at, rv.retainer_at, rv.reshoot_at, rv.bad_at,
        (SELECT ROUND(SUM(gmv),2) FROM video_daily d WHERE d.video_id = rv.video_id) AS gmv,
        (SELECT SUM(views) FROM video_daily d WHERE d.video_id = rv.video_id) AS views
      , pv.paid, pv.cost
      FROM reviews rv JOIN videos v ON v.video_id = rv.video_id
      LEFT JOIN products p ON p.product_id = rv.product_id
      LEFT JOIN paid_videos pv ON pv.video_id = rv.video_id
      WHERE (rv.retainer = 1 OR rv.reshoot = 1 OR rv.bad = 1 OR COALESCE(rv.note, '') <> '')
      ORDER BY rv.updated_at DESC LIMIT 20000`).all();
    const t = await db.prepare(`SELECT username, stage, existing, updated_at FROM retainers ORDER BY updated_at DESC`).all();
    return json({ rows: r.results || [], retainers: t.results || [] });
  }
  const rg = range(body);
  if (!rg) return json({ error: "bad_range" }, 400);
  const pc = productClause(body);

  if (op === "daily") {
    const r = await db.prepare(`SELECT d.date, ROUND(SUM(d.gmv),2) AS gmv, SUM(d.views) AS views,
        SUM(d.sku_orders) AS sku_orders, SUM(d.units_sold) AS units_sold,
        SUM(CASE WHEN d.gmv > 0 THEN 1 ELSE 0 END) AS selling_videos, COUNT(*) AS active_videos
      FROM video_daily d WHERE d.date >= ? AND d.date <= ?${pc.sql}
      GROUP BY d.date ORDER BY d.date`).bind(rg.from, rg.to, ...pc.args).all();
    return json({ rows: r.results || [] });
  }

  if (op === "videos") {
    const limit = Math.min(Math.max(Number(body.limit) || 100, 1), 500);
    const offset = Math.max(Number(body.offset) || 0, 0);
    const sort = SORTS[body.sort] || SORTS.gmv;
    const q = String(body.q || "").trim();
    const qSql = q ? " AND (v.title LIKE ? OR v.username LIKE ? OR v.video_id = ?)" : "";
    const qArgs = q ? [`%${q}%`, `%${q}%`, q] : [];
    const minGmv = Number(body.minGmv) || 0;
    const base = `FROM video_daily d LEFT JOIN videos v ON v.video_id = d.video_id
      WHERE d.date >= ? AND d.date <= ?${pc.sql}${qSql}
      GROUP BY d.video_id HAVING SUM(d.gmv) >= ?`;
    const args = [rg.from, rg.to, ...pc.args, ...qArgs, minGmv];
    const [rows, cnt] = await db.batch([
      db.prepare(`SELECT d.video_id, v.title, v.username, v.post_time,
          ROUND(SUM(d.gmv),2) AS gmv, SUM(d.views) AS views, SUM(d.sku_orders) AS sku_orders,
          SUM(d.units_sold) AS units_sold,
          CASE WHEN SUM(d.views) > 0 THEN SUM(d.ctr * d.views) / SUM(d.views) ELSE 0 END AS ctr,
          CASE WHEN SUM(d.views) > 0 THEN SUM(d.gmv) * 1000.0 / SUM(d.views) ELSE 0 END AS gpm,
          (SELECT group_concat(COALESCE(p.name, vp.product_id), ' | ') FROM video_products vp
             LEFT JOIN products p ON p.product_id = vp.product_id WHERE vp.video_id = d.video_id) AS products
        ${base} ORDER BY ${sort} LIMIT ? OFFSET ?`).bind(...args, limit, offset),
      db.prepare(`SELECT COUNT(*) AS n FROM (SELECT d.video_id ${base})`).bind(...args),
    ]);
    return json({ rows: rows.results || [], total: cnt.results?.[0]?.n || 0 });
  }

  if (op === "creators") {
    const limit = Math.min(Math.max(Number(body.limit) || 100, 1), 500);
    const r = await db.prepare(`SELECT v.username, COUNT(DISTINCT d.video_id) AS videos,
        ROUND(SUM(d.gmv),2) AS gmv, SUM(d.views) AS views, SUM(d.sku_orders) AS sku_orders,
        SUM(d.units_sold) AS units_sold
      FROM video_daily d LEFT JOIN videos v ON v.video_id = d.video_id
      WHERE d.date >= ? AND d.date <= ?${pc.sql}
      GROUP BY v.username ORDER BY gmv DESC LIMIT ?`).bind(rg.from, rg.to, ...pc.args, limit).all();
    return json({ rows: r.results || [] });
  }

  if (op === "product_perf") {
    // 영상 하나에 제품이 여러 개면 각 제품에 그 영상 성과가 모두 잡힌다 (합계가 전체보다 클 수 있음)
    const r = await db.prepare(`SELECT vp.product_id, p.name, COUNT(DISTINCT d.video_id) AS videos,
        ROUND(SUM(d.gmv),2) AS gmv, SUM(d.views) AS views, SUM(d.sku_orders) AS sku_orders,
        SUM(d.units_sold) AS units_sold
      FROM video_daily d JOIN video_products vp ON vp.video_id = d.video_id
      LEFT JOIN products p ON p.product_id = vp.product_id
      WHERE d.date >= ? AND d.date <= ?
      GROUP BY vp.product_id ORDER BY gmv DESC LIMIT 200`).bind(rg.from, rg.to).all();
    return json({ rows: r.results || [] });
  }

  if (op === "video_daily") {
    const r = await db.prepare(`SELECT date, gmv, views, sku_orders, units_sold, ctr
      FROM video_daily WHERE video_id = ? AND date >= ? AND date <= ? ORDER BY date`)
      .bind(String(body.video_id || ""), rg.from, rg.to).all();
    return json({ rows: r.results || [] });
  }

  // ───────── 일일 검수: 게시일 기준 영상 (제품별로 묶는 건 화면에서) ─────────
  if (op === "posted") {
    const pc2 = body.product
      ? { sql: " AND vp.product_id = ?", args: [String(body.product)] } : { sql: "", args: [] };
    const r = await db.prepare(`SELECT v.video_id, v.title, v.username, v.post_time,
        vp.product_id, p.name AS product_name,
        (SELECT ROUND(SUM(gmv),2) FROM video_daily d WHERE d.video_id = v.video_id) AS gmv,
        (SELECT SUM(views) FROM video_daily d WHERE d.video_id = v.video_id) AS views,
        (SELECT SUM(sku_orders) FROM video_daily d WHERE d.video_id = v.video_id) AS sku_orders,
        rv.retainer, rv.reshoot, ${hasAll(cols) ? "rv.bad, rv.retainer_at, rv.reshoot_at, rv.bad_at" : "0 AS bad"}, rv.note, rv.reviewer, rv.updated_at AS reviewed_at,
        (SELECT stage FROM retainers t WHERE t.username = v.username AND t.stage NOT IN ('done','drop')
           ORDER BY t.updated_at DESC LIMIT 1) AS retainer_stage,
        (SELECT MAX(existing) FROM retainers t WHERE t.username = v.username) AS retainer_existing,
        pv.paid, pv.cost, pv.content_type
      FROM videos v
      LEFT JOIN paid_videos pv ON pv.video_id = v.video_id
      LEFT JOIN video_products vp ON vp.video_id = v.video_id
      LEFT JOIN products p ON p.product_id = vp.product_id
      LEFT JOIN reviews rv ON rv.video_id = v.video_id
      WHERE v.post_time >= ? AND v.post_time < ?${pc2.sql}
      ORDER BY p.name, views DESC LIMIT 5000`)
      .bind(rg.from, nextDay(rg.to), ...pc2.args).all();
    return json({ rows: r.results || [] });
  }
  return json({ error: "unknown_op" }, 404);
}

export async function handleData(request, env, path) {
  try {
    return await handleDataInner(request, env, path);
  } catch (e) {
    // D1 오류(한도 초과 등)를 HTML 오류 페이지 대신 원인과 함께 돌려준다
    const msg = String((e && e.message) || e);
    console.log("data err", path, msg);
    if (/row write limit|row read limit/i.test(msg)) return json({ error: "d1_limit", detail: msg.slice(0, 300) }, 503);
    return json({ error: "server_error", detail: msg.slice(0, 300) }, 500);
  }
}

async function handleDataInner(request, env, path) {
  if (!env.DATA) return json({ error: "no_data_db" }, 500);
  if (!env.TTS_APP_SECRET) return json({ error: "no_secret" }, 500);
  const raw = await request.text();
  // 서명·키 확인 뒤에 마켓 DB를 고른다
  const pick = (body) => {
    const market = marketOf(body);
    const db = market && env[MARKETS[market]];
    return db ? { market, db } : null;
  };
  const noMarket = () => json({ error: "market_not_ready", detail: "이 마켓의 데이터 저장소가 아직 연결되지 않았습니다" }, 404);
  if (path === "/data/ingest") {
    const sig = (request.headers.get("x-report-sign") || "").trim().toLowerCase();
    const expected = await hmacHex(env.TTS_APP_SECRET, (env.TTS_APP_KEY || "") + raw);
    if (!safeEqual(expected, sig)) return new Response("invalid signature", { status: 401 });
    const body = JSON.parse(raw || "{}");
    const m = pick(body);
    if (!m) return noMarket();
    await ensureSchema(m.db, m.market);
    return ingest(m.db, body);
  }
  if (path === "/data/query") {
    const key = (request.headers.get("x-dash-key") || "").trim().toLowerCase();
    const expected = await hmacHex(env.TTS_APP_SECRET, "dashboard-read-v1");
    if (!safeEqual(expected, key)) return new Response("unauthorized", { status: 401 });
    let body;
    try { body = JSON.parse(raw || "{}"); } catch { return json({ error: "bad_json" }, 400); }
    const m = pick(body);
    if (!m) return noMarket();
    return query(m.db, body, await ensureSchema(m.db, m.market));
  }
  return json({ error: "unknown" }, 404);
}
