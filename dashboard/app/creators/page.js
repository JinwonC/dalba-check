"use client";
import { Fragment, useEffect, useMemo, useState } from "react";
import { api, usd, int, tiktokUrl } from "../../lib/client";
import { ProductPicker } from "../productpicker";
import { PaidBadge, costText, PaidFilter } from "../paidbadge";

const STAGE_LABEL = {
  candidate: "후보", contact: "컨택", contract: "계약서 요청", in_progress: "협업중",
  done: "협업완료", hold: "보류", drop: "무산",
};
const kst = (sec) => (sec ? new Date((sec + 9 * 3600) * 1000).toISOString().slice(0, 10) : "");

// 메모에서 자주 나온 말 (간단 요약). 조사·흔한 말은 뺌
const STOP = new Set(["the", "and", "for", "with", "this", "that", "is", "are", "to", "of", "a", "in", "on", "it",
  "영상", "제품", "너무", "좀", "잘", "더", "및", "등", "것", "수", "있음", "없음", "그냥", "약간", "조금"]);
function keywords(notes, n = 6) {
  const c = new Map();
  for (const t of notes) {
    const seen = new Set();
    for (let w of t.toLowerCase().split(/[\s,./!?·:;()"'\[\]~\-]+/)) {
      w = w.replace(/(은|는|이|가|을|를|에|의|도|로|으로|에서|하고|임|함|했음|해요|합니다)$/u, "");
      if (!w || (w.length < 2 && !/[가-힣]/.test(w)) || STOP.has(w) || /^\d+$/.test(w) || seen.has(w)) continue;
      seen.add(w); c.set(w, (c.get(w) || 0) + 1);
    }
  }
  return [...c.entries()].filter(([, k]) => k > 1 || notes.length <= 2).sort((a, b) => b[1] - a[1]).slice(0, n);
}

const SORTS = [
  { key: "retainer", label: "리테이너 많은 순" },
  { key: "gmv", label: "GMV 높은 순" },
  { key: "recent", label: "최근 평가 순" },
  { key: "bad", label: "BAD 많은 순" },
];

export default function Creators() {
  const [data, setData] = useState({ rows: [], retainers: [] });
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [product, setProduct] = useState("");
  const [sort, setSort] = useState("retainer");
  const [hideBad, setHideBad] = useState(false);
  const [paidF, setPaidF] = useState("");
  const [openU, setOpenU] = useState(null);

  useEffect(() => {
    api({ op: "creator_eval" }).then(setData).catch((e) => setErr(e.message)).finally(() => setLoading(false));
  }, []);

  const products = useMemo(() => {
    const m = new Map();
    for (const r of data.rows) if (r.product_id) {
      const x = m.get(r.product_id) || { value: r.product_id, id: r.product_id, name: r.product_name || r.product_id, users: new Set() };
      x.users.add(r.username); m.set(r.product_id, x);
    }
    return [...m.values()].map((x) => ({ ...x, count: x.users.size })).sort((a, b) => b.count - a.count);
  }, [data]);

  // 크리에이터별 합산
  const creators = useMemo(() => {
    // 진행 중인 리테이너 단계 (없으면 가장 최근 단계: 협업완료·무산)
    const active = new Map(); const latest = new Map(); const existing = new Set();
    for (const t of data.retainers) {
      if (t.existing) existing.add(t.username);
      if (!latest.has(t.username)) latest.set(t.username, t.stage);
      if (!active.has(t.username) && !["done", "drop"].includes(t.stage)) active.set(t.username, t.stage);
    }
    const m = new Map();
    for (const r of data.rows) {
      const u = r.username || "(알 수 없음)";
      if (!m.has(u)) m.set(u, { username: u, videos: [], retainer: 0, reshoot: 0, bad: 0, gmv: 0, views: 0, last: 0,
        products: new Map(), notes: [], reviewers: new Set(), paid: 0, cost: 0 });
      const c = m.get(u);
      c.videos.push(r);
      c.retainer += r.retainer ? 1 : 0; c.reshoot += r.reshoot ? 1 : 0; c.bad += r.bad ? 1 : 0;
      c.gmv += r.gmv || 0; c.views += r.views || 0; c.last = Math.max(c.last, r.updated_at || 0);
      if (r.product_id) c.products.set(r.product_id, (c.products.get(r.product_id) || 0) + 1);
      if (r.note) c.notes.push(r.note);
      if (r.paid) { c.paid += 1; c.cost += r.cost || 0; }
      if (r.reviewer) c.reviewers.add(r.reviewer);
    }
    return [...m.values()].map((c) => ({
      ...c, stage: active.get(c.username) || null, lastStage: latest.get(c.username) || null,
      existing: existing.has(c.username), kw: keywords(c.notes),
    }));
  }, [data]);

  const pname = useMemo(() => new Map(products.map((p) => [p.id, p.name])), [products]);
  const shown = creators
    .filter((c) => (!product || c.products.has(product)) && (!hideBad || !c.bad) &&
      (!paidF || (paidF === "paid" ? c.paid > 0 : c.paid === 0)) &&
      (!q || c.username.toLowerCase().includes(q.toLowerCase().replace(/^@/, ""))))
    .sort((a, b) => sort === "gmv" ? b.gmv - a.gmv : sort === "recent" ? b.last - a.last : sort === "bad" ? b.bad - a.bad || b.videos.length - a.videos.length
      : b.retainer - a.retainer || a.bad - b.bad || b.gmv - a.gmv);

  return (
    <main className="wrap">
      <header className="top">
        <div>
          <h1>크리에이터 평가 <span className="muted">Creators</span></h1>
          <p className="muted">일일 검수에서 체크한 리테이너 후보·재촬영 유도·BAD와 메모를 크리에이터별로 모았습니다. 제품을 고르면 그 제품 영상으로 평가된 크리에이터만 보입니다.</p>
        </div>
      </header>
      {err && <div className="error card">오류: {err}</div>}

      <section className="filters card">
        <ProductPicker label="제품" value={product} onChange={setProduct} items={products} allLabel="전체 제품" />
        <label>정렬
          <select value={sort} onChange={(e) => setSort(e.target.value)}>{SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
        </label>
        <input placeholder="크리에이터 검색" value={q} onChange={(e) => setQ(e.target.value)} />
        <PaidFilter value={paidF} onChange={setPaidF} paidLabel="유가 협업 있음" freeLabel="유가 없음" />
        <label className="chk"><input type="checkbox" checked={hideBad} onChange={(e) => setHideBad(e.target.checked)} /> BAD 있는 크리에이터 숨기기</label>
        <span className="muted count">크리에이터 {int(shown.length)}명</span>
      </section>

      <section className="card">
        {loading ? <div className="empty">불러오는 중…</div> : (
          <div className="table-wrap">
            <table className="ce">
              <thead>
                <tr>
                  <th>크리에이터</th><th className="num">평가 영상</th><th className="num">리테이너</th><th className="num">재촬영</th>
                  <th className="num">BAD</th><th className="num">평가 영상 성과</th><th>제품</th><th>메모 요약</th><th>최근 평가</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => {
                  const open = openU === c.username;
                  return (
                    <Fragment key={c.username}>
                      <tr className={"ce-row" + (open ? " open" : "")} onClick={() => setOpenU(open ? null : c.username)}>
                        <td>
                          <span className="ce-caret">{open ? "▾" : "▸"}</span>{" "}
                          <a href={`https://www.tiktok.com/@${c.username}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}><b>@{c.username}</b></a>
                          <div>
                            {c.stage && <span className="badge accent">리테이너 {STAGE_LABEL[c.stage]}</span>}
                            {!c.stage && c.lastStage && <span className="badge">리테이너 {STAGE_LABEL[c.lastStage]}</span>}
                            {c.existing && <span className="badge warn">기존 협업</span>}
                          </div>
                        </td>
                        <td className="num">{c.videos.length}</td>
                        <td className="num">{c.retainer ? <span className="cnt good">{c.retainer}</span> : <span className="muted">0</span>}</td>
                        <td className="num">{c.reshoot ? <span className="cnt warn">{c.reshoot}</span> : <span className="muted">0</span>}</td>
                        <td className="num">{c.bad ? <span className="cnt bad">{c.bad}</span> : <span className="muted">0</span>}</td>
                        <td className="num small">{usd(c.gmv)}<br /><span className="muted">{int(c.views)} 조회</span>
                          {c.paid > 0 && <div><span className="badge paid">유가 {c.paid}{c.cost ? ` · ${costText(c.cost)}` : ""}</span></div>}</td>
                        <td className="small ce-prods">
                          {[...c.products.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, n]) => (
                            <div key={id} title={pname.get(id)} className="ce-prod">{pname.get(id) || id} <span className="muted">×{n}</span></div>
                          ))}
                          {c.products.size > 3 && <span className="muted">외 {c.products.size - 3}개</span>}
                        </td>
                        <td className="small ce-notes">
                          {c.kw.length > 0 && <div className="kw">{c.kw.map(([w, n]) => <span key={w} className="badge">{w}{n > 1 ? ` ${n}` : ""}</span>)}</div>}
                          {c.notes[0] && <div className="ce-note">“{c.notes[0]}”</div>}
                          {c.notes.length > 1 && <span className="muted">메모 {c.notes.length}개 · 펼쳐서 보기</span>}
                          {!c.notes.length && <span className="muted">-</span>}
                        </td>
                        <td className="small">{kst(c.last)}<div className="muted">{[...c.reviewers].join(", ")}</div></td>
                      </tr>
                      {open && (
                        <tr className="ce-detail"><td colSpan={9}>
                          <table>
                            <thead><tr><th>영상</th><th>제품</th><th className="num">성과</th><th>평가</th><th>메모</th><th>검수</th></tr></thead>
                            <tbody>
                              {c.videos.map((r) => (
                                <tr key={r.video_id}>
                                  <td><a className="vtitle" href={tiktokUrl(r.username, r.video_id)} target="_blank" rel="noreferrer" title={r.title}>{r.title || r.video_id}</a>
                                    <PaidBadge r={r} />
                                    <div className="muted small">{(r.post_time || "").slice(0, 10)} 게시</div></td>
                                  <td className="small ce-prod" title={r.product_name}>{r.product_name || "-"}</td>
                                  <td className="num small">{usd(r.gmv)}<br /><span className="muted">{int(r.views)}</span></td>
                                  <td className="small">
                                    {r.retainer ? <span className="badge accent">리테이너 {r.retainer_at || ""}</span> : null}
                                    {r.reshoot ? <span className="badge warn">재촬영 {r.reshoot_at || ""}</span> : null}
                                    {r.bad ? <span className="badge" style={{ color: "var(--bad)", background: "var(--bad-soft)" }}>BAD {r.bad_at || ""}</span> : null}
                                  </td>
                                  <td className="small">{r.note || ""}</td>
                                  <td className="muted small">{r.reviewer || ""}<br />{kst(r.updated_at)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td></tr>
                      )}
                    </Fragment>
                  );
                })}
                {!shown.length && <tr><td colSpan={9} className="empty">아직 평가된 크리에이터가 없습니다. 일일 검수에서 체크하거나 메모를 남기면 여기에 쌓입니다.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="muted small">평가 영상 성과 = 평가한 영상들의 게시 후 누적 GMV·조회수 합계 (유가 = 유/무가 성과 트래킹 시트에서 PAID인 영상 수 · 비용 합). 메모 요약은 메모에서 여러 번 나온 단어입니다. 행을 누르면 영상별 평가와 메모 전체가 보입니다.</p>
    </main>
  );
}
