/**
 * TikTok 데이터 저장소 API (Cloudflare D1, 바인딩 DATA)
 *
 *  - POST /data/ingest  : GitHub Actions(tiktok_to_d1.py)가 TikTok API에서 받은 영상 성과를 적재
 *                         서명 x-report-sign = HMAC-SHA256(app_secret, app_key + body)  (/report/* 와 동일)
 *  - POST /data/query   : Vercel 대시보드가 조회 (읽기 전용)
 *                         헤더 x-dash-key = HMAC-SHA256(app_secret, "dashboard-read-v1")
 *                         → Vercel에는 앱 시크릿이 아니라 이 파생 키만 둔다. 시크릿을 바꾸면 키도 다시 계산.
 *
 * 저장 단위: 영상 × 일자(LA). 사이트에서 어떤 기간이든 합산해서 보여준다.
 */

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
];

let ready = false;
async function ensureSchema(env) {
  if (ready) return;
  await env.DATA.batch(SCHEMA.map((s) => env.DATA.prepare(s)));
  ready = true;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// ───────── 적재 ─────────
// body: { date, reset, final, total, videos: [{id,title,username,post_time,gmv,views,sku_orders,units_sold,ctr,products:[{id,name}]}] }
//  reset=true  : 그 날짜 기존 행을 먼저 지움 (하루치를 다 받은 뒤 첫 배치에만)
//  final=true  : 마지막 배치 → sync_log에 완료 기록
async function ingest(env, body) {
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
  if (body.reset) st.push(env.DATA.prepare("DELETE FROM video_daily WHERE date = ?").bind(date));
  if (videos.length) {
    st.push(env.DATA.prepare(`INSERT OR REPLACE INTO video_daily
        (date, video_id, gmv, views, sku_orders, units_sold, ctr)
      SELECT ?1, json_extract(value,'$.id'), json_extract(value,'$.gmv'), json_extract(value,'$.views'),
             json_extract(value,'$.sku_orders'), json_extract(value,'$.units_sold'), json_extract(value,'$.ctr')
      FROM json_each(?2)`).bind(date, vj));
    st.push(env.DATA.prepare(`INSERT INTO videos (video_id, title, username, post_time, updated_at)
      SELECT json_extract(value,'$.id'), json_extract(value,'$.title'), json_extract(value,'$.username'),
             json_extract(value,'$.post_time'), ?2
      FROM json_each(?1) WHERE true
      ON CONFLICT(video_id) DO UPDATE SET
        title = COALESCE(NULLIF(excluded.title,''), videos.title),
        username = COALESCE(NULLIF(excluded.username,''), videos.username),
        post_time = COALESCE(NULLIF(excluded.post_time,''), videos.post_time),
        updated_at = excluded.updated_at`).bind(vj, now));
  }
  if (vp.length) {
    st.push(env.DATA.prepare(`INSERT OR IGNORE INTO video_products (video_id, product_id)
      SELECT json_extract(value,'$.v'), json_extract(value,'$.p') FROM json_each(?1)`)
      .bind(JSON.stringify(vp)));
  }
  if (prods.size) {
    st.push(env.DATA.prepare(`INSERT INTO products (product_id, name)
      SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]') FROM json_each(?1) WHERE true
      ON CONFLICT(product_id) DO UPDATE SET name = excluded.name`)
      .bind(JSON.stringify([...prods.entries()])));
  }
  if (body.final) {
    st.push(env.DATA.prepare("INSERT OR REPLACE INTO sync_log (date, videos, synced_at) VALUES (?,?,?)")
      .bind(date, Number(body.total || 0), now));
  }
  if (st.length) await env.DATA.batch(st);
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

async function query(env, body) {
  const db = env.DATA;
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
  return json({ error: "unknown_op" }, 404);
}

export async function handleData(request, env, path) {
  if (!env.DATA) return json({ error: "no_data_db" }, 500);
  if (!env.TTS_APP_SECRET) return json({ error: "no_secret" }, 500);
  const raw = await request.text();
  if (path === "/data/ingest") {
    const sig = (request.headers.get("x-report-sign") || "").trim().toLowerCase();
    const expected = await hmacHex(env.TTS_APP_SECRET, (env.TTS_APP_KEY || "") + raw);
    if (!safeEqual(expected, sig)) return new Response("invalid signature", { status: 401 });
    await ensureSchema(env);
    return ingest(env, JSON.parse(raw || "{}"));
  }
  if (path === "/data/query") {
    const key = (request.headers.get("x-dash-key") || "").trim().toLowerCase();
    const expected = await hmacHex(env.TTS_APP_SECRET, "dashboard-read-v1");
    if (!safeEqual(expected, key)) return new Response("unauthorized", { status: 401 });
    await ensureSchema(env);
    let body;
    try { body = JSON.parse(raw || "{}"); } catch { return json({ error: "bad_json" }, 400); }
    return query(env, body);
  }
  return json({ error: "unknown" }, 404);
}
