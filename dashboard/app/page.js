"use client";
import { useEffect, useMemo, useState, useCallback } from "react";

// ───────── 유틸 ─────────
async function api(body) {
  const r = await fetch("/api/data", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(body) });
  if (r.status === 401) { window.location.href = "/login"; throw new Error("unauthorized"); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}
const usd = (n) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd0 = (n) => "$" + Math.round(Number(n || 0)).toLocaleString("en-US");
const int = (n) => Math.round(Number(n || 0)).toLocaleString("en-US");
const pct = (n) => (Number(n || 0) * 100).toFixed(2) + "%";
const compact = (n) => {
  const v = Number(n || 0);
  if (v >= 1e6) return (v / 1e6).toFixed(1) + "M";
  if (v >= 1e3) return (v / 1e3).toFixed(1) + "K";
  return String(Math.round(v));
};
function addDays(s, n) {
  const d = new Date(s + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function toCsv(cols, rows) {
  const esc = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + [cols.map((c) => esc(c.label)).join(","),
    ...rows.map((r) => cols.map((c) => esc(c.csv ? c.csv(r) : r[c.key])).join(","))].join("\n");
}
function download(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

const PRESETS = [
  { key: "1", label: "최근 1일", days: 1 },
  { key: "7", label: "7일", days: 7 },
  { key: "30", label: "30일", days: 30 },
  { key: "90", label: "90일", days: 90 },
  { key: "all", label: "전체", days: null },
];

// ───────── 일별 GMV 막대 차트 (단일 계열, 호버 툴팁) ─────────
function DailyChart({ rows }) {
  const [hover, setHover] = useState(null);
  const W = 960, H = 220, padL = 56, padR = 12, padT = 12, padB = 28;
  if (!rows.length) return <div className="empty">이 기간에 데이터가 없습니다</div>;
  const max = Math.max(...rows.map((r) => r.gmv || 0), 1);
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  const nice = Math.ceil(max / step) * step;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * nice);
  const iw = W - padL - padR, ih = H - padT - padB;
  const slot = iw / rows.length;
  const bw = Math.max(Math.min(slot - 2, 28), 1);
  const y = (v) => padT + ih - (v / nice) * ih;
  const labelEvery = Math.ceil(rows.length / 10);
  const h = hover != null ? rows[hover] : null;
  return (
    <div className="chart-wrap" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="일별 GMV">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} className="grid" />
            <text x={padL - 8} y={y(t) + 4} className="axis" textAnchor="end">{usd0(t).replace(/,000$/, "K")}</text>
          </g>
        ))}
        {rows.map((r, i) => {
          const x = padL + i * slot + (slot - bw) / 2;
          const top = y(r.gmv || 0);
          const hh = Math.max(padT + ih - top, 0);
          const rad = Math.min(4, bw / 2, hh);
          // 위쪽만 둥근 막대 (기준선에 붙음)
          const d = `M${x},${padT + ih} V${top + rad} Q${x},${top} ${x + rad},${top} H${x + bw - rad} Q${x + bw},${top} ${x + bw},${top + rad} V${padT + ih} Z`;
          return (
            <g key={r.date}>
              <path d={d} className={"bar" + (hover === i ? " on" : "")} />
              <rect x={padL + i * slot} y={padT} width={slot} height={ih} fill="transparent"
                onMouseEnter={() => setHover(i)} />
              {i % labelEvery === 0 && (
                <text x={padL + i * slot + slot / 2} y={H - 8} className="axis" textAnchor="middle">{r.date.slice(5)}</text>
              )}
            </g>
          );
        })}
        <line x1={padL} x2={W - padR} y1={padT + ih} y2={padT + ih} className="baseline" />
      </svg>
      {h && (
        <div className="tip" style={{ left: `${((padL + hover * slot + slot / 2) / W) * 100}%` }}>
          <b>{h.date}</b>
          <div>GMV <b>{usd(h.gmv)}</b></div>
          <div>조회수 {int(h.views)} · 주문 {int(h.sku_orders)}</div>
          <div>성과 발생 영상 {int(h.active_videos)}</div>
        </div>
      )}
    </div>
  );
}

// ───────── 정렬 가능한 표 ─────────
function Table({ cols, rows, sort, onSort, rowKey }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.key} className={(c.num ? "num " : "") + (c.sort ? "sortable" : "")}
                onClick={() => c.sort && onSort && onSort(c.sort)}>
                {c.label}{sort && c.sort === sort ? " ▼" : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={rowKey ? rowKey(r) : i}>
              {cols.map((c) => <td key={c.key} className={c.num ? "num" : ""}>{c.render ? c.render(r) : r[c.key]}</td>)}
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={cols.length} className="empty">결과 없음</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

const tiktokUrl = (r) => `https://www.tiktok.com/@${r.username || "_"}/video/${r.video_id}`;

const VIDEO_COLS = [
  { key: "title", label: "영상", render: (r) => (
      <a href={tiktokUrl(r)} target="_blank" rel="noreferrer" className="vtitle" title={r.title}>
        {r.title || r.video_id}
      </a>) },
  { key: "username", label: "크리에이터", render: (r) => r.username ? "@" + r.username : "-" },
  { key: "products", label: "제품", render: (r) => <span className="prod" title={r.products}>{r.products || "-"}</span> },
  { key: "post_time", label: "게시일", sort: "post_time", render: (r) => (r.post_time || "").slice(0, 10) },
  { key: "gmv", label: "GMV", num: true, sort: "gmv", render: (r) => usd(r.gmv) },
  { key: "views", label: "조회수", num: true, sort: "views", render: (r) => int(r.views) },
  { key: "sku_orders", label: "SKU 주문", num: true, sort: "sku_orders", render: (r) => int(r.sku_orders) },
  { key: "units_sold", label: "판매수량", num: true, sort: "units_sold", render: (r) => int(r.units_sold) },
  { key: "ctr", label: "CTR", num: true, sort: "ctr", render: (r) => pct(r.ctr) },
  { key: "gpm", label: "GPM", num: true, sort: "gpm", render: (r) => usd(r.gpm) },
];
const VIDEO_CSV = [
  { key: "video_id", label: "Video ID", csv: (r) => "'" + r.video_id },
  { key: "title", label: "제목" }, { key: "username", label: "크리에이터" }, { key: "products", label: "제품" },
  { key: "post_time", label: "게시일" }, { key: "gmv", label: "GMV" }, { key: "views", label: "조회수" },
  { key: "sku_orders", label: "SKU 주문" }, { key: "units_sold", label: "판매수량" },
  { key: "ctr", label: "CTR" }, { key: "gpm", label: "GPM" }, { key: "url", label: "링크", csv: tiktokUrl },
];
const PRODUCT_COLS = [
  { key: "name", label: "제품", render: (r) => r.name || r.product_id },
  { key: "product_id", label: "상품 ID", render: (r) => <span className="mono">{r.product_id}</span> },
  { key: "videos", label: "영상 수", num: true, render: (r) => int(r.videos) },
  { key: "gmv", label: "GMV", num: true, render: (r) => usd(r.gmv) },
  { key: "views", label: "조회수", num: true, render: (r) => int(r.views) },
  { key: "sku_orders", label: "SKU 주문", num: true, render: (r) => int(r.sku_orders) },
  { key: "units_sold", label: "판매수량", num: true, render: (r) => int(r.units_sold) },
];
const CREATOR_COLS = [
  { key: "username", label: "크리에이터", render: (r) => r.username
      ? <a href={`https://www.tiktok.com/@${r.username}`} target="_blank" rel="noreferrer">@{r.username}</a> : "-" },
  { key: "videos", label: "영상 수", num: true, render: (r) => int(r.videos) },
  { key: "gmv", label: "GMV", num: true, render: (r) => usd(r.gmv) },
  { key: "views", label: "조회수", num: true, render: (r) => int(r.views) },
  { key: "sku_orders", label: "SKU 주문", num: true, render: (r) => int(r.sku_orders) },
  { key: "units_sold", label: "판매수량", num: true, render: (r) => int(r.units_sold) },
];

const PAGE = 100;

export default function Dashboard() {
  const [meta, setMeta] = useState(null);
  const [products, setProducts] = useState([]);
  const [preset, setPreset] = useState("7");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [product, setProduct] = useState("");
  const [tab, setTab] = useState("videos");
  const [daily, setDaily] = useState([]);
  const [showDailyTable, setShowDailyTable] = useState(false);
  const [videos, setVideos] = useState({ rows: [], total: 0 });
  const [sort, setSort] = useState("gmv");
  const [q, setQ] = useState("");
  const [qInput, setQInput] = useState("");
  const [page, setPage] = useState(0);
  const [prodPerf, setProdPerf] = useState([]);
  const [creators, setCreators] = useState([]);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    Promise.all([api({ op: "meta" }), api({ op: "products" })])
      .then(([m, p]) => {
        setMeta(m);
        setProducts(p.rows || []);
        if (m.last) { setTo(m.last); setFrom(addDays(m.last, -6)); }
      })
      .catch((e) => setErr(e.message));
  }, []);

  function applyPreset(key) {
    setPreset(key);
    if (!meta?.last) return;
    const p = PRESETS.find((x) => x.key === key);
    setTo(meta.last);
    setFrom(p.days ? addDays(meta.last, -(p.days - 1)) : meta.first);
    setPage(0);
  }

  const base = useMemo(() => ({ from, to, product: product || undefined }), [from, to, product]);
  const ready = !!(from && to);

  useEffect(() => {
    if (!ready) return;
    setLoading(true);
    api({ op: "daily", ...base }).then((d) => setDaily(d.rows || [])).catch((e) => setErr(e.message))
      .finally(() => setLoading(false));
  }, [base, ready]);

  useEffect(() => {
    if (!ready) return;
    if (tab === "videos") {
      api({ op: "videos", ...base, sort, q, limit: PAGE, offset: page * PAGE })
        .then((d) => setVideos({ rows: d.rows || [], total: d.total || 0 })).catch((e) => setErr(e.message));
    } else if (tab === "products") {
      api({ op: "product_perf", from, to }).then((d) => setProdPerf(d.rows || [])).catch((e) => setErr(e.message));
    } else if (tab === "creators") {
      api({ op: "creators", ...base, limit: 300 }).then((d) => setCreators(d.rows || [])).catch((e) => setErr(e.message));
    }
  }, [base, ready, tab, sort, q, page, from, to]);

  const kpi = useMemo(() => {
    const s = (k) => daily.reduce((a, r) => a + Number(r[k] || 0), 0);
    return { gmv: s("gmv"), views: s("views"), orders: s("sku_orders"), units: s("units_sold") };
  }, [daily]);

  const exportVideos = useCallback(async () => {
    const all = [];
    for (let off = 0; off < 5000; off += 500) {
      const d = await api({ op: "videos", ...base, sort, q, limit: 500, offset: off });
      all.push(...(d.rows || []));
      if ((d.rows || []).length < 500) break;
    }
    download(`tiktok_videos_${from}_${to}.csv`, toCsv(VIDEO_CSV, all));
  }, [base, sort, q, from, to]);

  async function logout() {
    await fetch("/api/logout", { method: "POST" });
    window.location.href = "/login";
  }

  const syncedAt = meta?.synced_at ? new Date(meta.synced_at * 1000).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" }) : "-";
  const productName = products.find((p) => p.product_id === product)?.name;

  return (
    <main className="wrap">
      <header className="top">
        <div>
          <h1>d'Alba US · TikTok 영상 성과</h1>
          <p className="muted">
            TikTok Shop API → Cloudflare 저장소 · 날짜는 LA 기준 ·
            {meta?.first ? ` 보유 기간 ${meta.first} ~ ${meta.last}` : " 아직 적재된 데이터가 없습니다"} · 마지막 적재 {syncedAt}
          </p>
        </div>
        <button className="ghost" onClick={logout}>로그아웃</button>
      </header>

      {err && <div className="error card">오류: {err}</div>}

      <section className="filters card">
        <div className="seg">
          {PRESETS.map((p) => (
            <button key={p.key} className={preset === p.key ? "on" : ""} onClick={() => applyPreset(p.key)}>{p.label}</button>
          ))}
        </div>
        <label>시작 <input type="date" value={from} min={meta?.first} max={to || meta?.last}
          onChange={(e) => { setFrom(e.target.value); setPreset(""); setPage(0); }} /></label>
        <label>종료 <input type="date" value={to} min={from || meta?.first} max={meta?.last}
          onChange={(e) => { setTo(e.target.value); setPreset(""); setPage(0); }} /></label>
        <label>제품
          <select value={product} onChange={(e) => { setProduct(e.target.value); setPage(0); }}>
            <option value="">전체 제품</option>
            {products.map((p) => <option key={p.product_id} value={p.product_id}>{p.name || p.product_id}</option>)}
          </select>
        </label>
      </section>

      <section className="kpis">
        <div className="card kpi"><span>GMV</span><b>{usd(kpi.gmv)}</b></div>
        <div className="card kpi"><span>조회수</span><b>{compact(kpi.views)}</b></div>
        <div className="card kpi"><span>SKU 주문</span><b>{int(kpi.orders)}</b></div>
        <div className="card kpi"><span>판매수량</span><b>{int(kpi.units)}</b></div>
        <div className="card kpi"><span>GPM (1천 조회당 GMV)</span><b>{usd(kpi.views ? (kpi.gmv * 1000) / kpi.views : 0)}</b></div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>일별 GMV{productName ? ` · ${productName}` : ""}</h2>
          <button className="ghost" onClick={() => setShowDailyTable((v) => !v)}>{showDailyTable ? "차트로 보기" : "표로 보기"}</button>
        </div>
        {loading && !daily.length ? <div className="empty">불러오는 중…</div>
          : showDailyTable ? (
            <Table rows={[...daily].reverse()} rowKey={(r) => r.date} cols={[
              { key: "date", label: "날짜" },
              { key: "gmv", label: "GMV", num: true, render: (r) => usd(r.gmv) },
              { key: "views", label: "조회수", num: true, render: (r) => int(r.views) },
              { key: "sku_orders", label: "SKU 주문", num: true, render: (r) => int(r.sku_orders) },
              { key: "units_sold", label: "판매수량", num: true, render: (r) => int(r.units_sold) },
              { key: "active_videos", label: "성과 발생 영상", num: true, render: (r) => int(r.active_videos) },
            ]} />
          ) : <DailyChart rows={daily} />}
      </section>

      <section className="card">
        <div className="card-head">
          <div className="tabs">
            <button className={tab === "videos" ? "on" : ""} onClick={() => setTab("videos")}>영상</button>
            <button className={tab === "products" ? "on" : ""} onClick={() => setTab("products")}>제품별</button>
            <button className={tab === "creators" ? "on" : ""} onClick={() => setTab("creators")}>크리에이터별</button>
          </div>
          {tab === "videos" && (
            <div className="row">
              <form onSubmit={(e) => { e.preventDefault(); setQ(qInput); setPage(0); }}>
                <input placeholder="제목·크리에이터·영상ID 검색" value={qInput} onChange={(e) => setQInput(e.target.value)} />
              </form>
              <button className="ghost" onClick={exportVideos}>CSV 다운로드</button>
            </div>
          )}
          {tab === "products" && (
            <button className="ghost" onClick={() => download(`tiktok_products_${from}_${to}.csv`, toCsv(PRODUCT_COLS, prodPerf))}>CSV 다운로드</button>
          )}
          {tab === "creators" && (
            <button className="ghost" onClick={() => download(`tiktok_creators_${from}_${to}.csv`, toCsv(CREATOR_COLS, creators))}>CSV 다운로드</button>
          )}
        </div>

        {tab === "videos" && (
          <>
            <Table cols={VIDEO_COLS} rows={videos.rows} sort={sort} rowKey={(r) => r.video_id}
              onSort={(s) => { setSort(s); setPage(0); }} />
            <div className="pager">
              <span className="muted">{int(videos.total)}개 영상 중 {videos.total ? page * PAGE + 1 : 0}–{Math.min((page + 1) * PAGE, videos.total)}</span>
              <button className="ghost" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>이전</button>
              <button className="ghost" disabled={(page + 1) * PAGE >= videos.total} onClick={() => setPage((p) => p + 1)}>다음</button>
            </div>
          </>
        )}
        {tab === "products" && (
          <>
            <p className="muted small">영상 하나에 제품이 여러 개 붙어 있으면 각 제품에 그 영상 성과가 모두 잡혀서, 제품 합계가 전체보다 클 수 있습니다.</p>
            <Table cols={PRODUCT_COLS} rows={prodPerf} rowKey={(r) => r.product_id} />
          </>
        )}
        {tab === "creators" && <Table cols={CREATOR_COLS} rows={creators} rowKey={(r) => r.username || "-"} />}
      </section>
    </main>
  );
}
