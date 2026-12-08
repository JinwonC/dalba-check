"use client";
import { useEffect, useMemo, useState } from "react";
import { api, usd, int, tiktokUrl, addDays, getReviewer, setReviewerName } from "../../lib/client";

const STAGE_LABEL = {
  candidate: "후보", contact: "컨택", contract: "계약서 요청", in_progress: "협업중",
  done: "협업완료", hold: "보류", drop: "무산",
};

// 한 행 = 영상 하나 (제품 그룹 안). 체크하면 바로 저장
function Row({ r, reviewer, onSaved }) {
  const [retainer, setRetainer] = useState(!!r.retainer);
  const [reshoot, setReshoot] = useState(!!r.reshoot);
  const [bad, setBad] = useState(!!r.bad);
  const [note, setNote] = useState(r.note || "");
  const [state, setState] = useState("");

  async function save(next) {
    if (!reviewer) { alert("먼저 오른쪽 위에 검수자 이름을 입력하세요 / Enter your name first"); return false; }
    setState("저장 중…");
    try {
      const res = await api({ op: "review_set", video_id: r.video_id, product_id: r.product_id,
        retainer: next.retainer, reshoot: next.reshoot, bad: next.bad, note: next.note, reviewer });
      setState(res.created ? "저장 · 리테이너 후보 등록" : "저장됨");
      onSaved && onSaved(r.video_id, { ...next, reviewer, created: res.created });
      return true;
    } catch (e) {
      setState("오류: " + e.message);
      return false;
    }
  }

  const reviewed = r.reviewer || state.startsWith("저장");
  return (
    <tr className={reviewed ? "done" : ""}>
      <td>
        <a href={tiktokUrl(r.username, r.video_id)} target="_blank" rel="noreferrer" className="vtitle" title={r.title}>
          {r.title || r.video_id}
        </a>
      </td>
      <td>
        {r.username ? <a href={`https://www.tiktok.com/@${r.username}`} target="_blank" rel="noreferrer">@{r.username}</a> : "-"}
        {r.retainer_stage && <div><span className="badge warn">리테이너 {STAGE_LABEL[r.retainer_stage] || r.retainer_stage}</span></div>}
        {!r.retainer_stage && r.retainer_existing ? <div><span className="badge warn">기존 협업</span></div> : null}
      </td>
      <td className="num">{(r.post_time || "").slice(5, 16)}</td>
      <td className="num">{int(r.views)}</td>
      <td className="num">{usd(r.gmv)}</td>
      <td>
        <label className="chk">
          <input type="checkbox" checked={retainer} onChange={async (e) => {
            const v = e.target.checked; setRetainer(v);
            if (!(await save({ retainer: v, reshoot, bad, note }))) setRetainer(!v);
          }} /> 리테이너 후보
        </label>
      </td>
      <td>
        <label className="chk">
          <input type="checkbox" checked={reshoot} onChange={async (e) => {
            const v = e.target.checked; setReshoot(v);
            if (!(await save({ retainer, reshoot: v, bad, note }))) setReshoot(!v);
          }} /> 재촬영 유도
        </label>
      </td>
      <td>
        <label className="chk bad">
          <input type="checkbox" checked={bad} onChange={async (e) => {
            const v = e.target.checked; setBad(v);
            if (!(await save({ retainer, reshoot, bad: v, note }))) setBad(!v);
          }} /> BAD
        </label>
      </td>
      <td>
        <input className="note-input" value={note} placeholder="메모 / note" onChange={(e) => setNote(e.target.value)}
          onBlur={() => note !== (r.note || "") && save({ retainer, reshoot, bad, note })} />
      </td>
      <td className="muted small status">{state || (r.reviewer ? `✓ ${r.reviewer}` : "")}</td>
    </tr>
  );
}

export default function Review() {
  const [meta, setMeta] = useState(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [product, setProduct] = useState("");
  const [onlyTodo, setOnlyTodo] = useState(false);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [reviewer, setReviewer] = useState("");

  useEffect(() => {
    setReviewer(getReviewer());
    api({ op: "meta" }).then((m) => {
      setMeta(m);
      // 기본: 데이터가 있는 마지막 날 = '전일'
      if (m.last) { setFrom((f) => f || m.last); setTo((t) => t || m.last); }
    }).catch((e) => setErr(e.message));
  }, []);

  useEffect(() => {
    if (!from || !to) return;
    setLoading(true); setErr("");
    api({ op: "posted", from, to }).then((d) => setRows(d.rows || [])).catch((e) => setErr(e.message))
      .finally(() => setLoading(false));
  }, [from, to]);

  // 제품(PID)별로 묶기. 제품이 없는 영상은 '제품 미연결'
  const groups = useMemo(() => {
    const m = new Map();
    for (const r of rows) {
      const key = r.product_id || "_none";
      if (!m.has(key)) m.set(key, { id: r.product_id, name: r.product_name || (r.product_id ? r.product_id : "제품 미연결"), rows: [] });
      m.get(key).rows.push(r);
    }
    return [...m.values()].sort((a, b) => b.rows.length - a.rows.length);
  }, [rows]);

  const shown = groups
    .filter((g) => !product || (g.id || "_none") === product)
    .map((g) => ({ ...g, rows: onlyTodo ? g.rows.filter((r) => !r.reviewer) : g.rows }))
    .filter((g) => g.rows.length);

  const videoCount = new Set(rows.map((r) => r.video_id)).size;
  const doneCount = new Set(rows.filter((r) => r.reviewer).map((r) => r.video_id)).size;

  function markSaved(vid, v) {
    setRows((rs) => rs.map((r) => r.video_id === vid
      ? { ...r, retainer: v.retainer ? 1 : 0, reshoot: v.reshoot ? 1 : 0, bad: v.bad ? 1 : 0, note: v.note, reviewer: v.reviewer,
          retainer_stage: r.retainer_stage || (v.created ? "candidate" : null) }
      : r));
  }

  const ym = (from || "").slice(0, 7);
  return (
    <main className="wrap">
      <header className="top">
        <div>
          <h1>일일 검수 <span className="muted">Daily review</span></h1>
          <p className="muted">게시일(post date) 기준으로 올라온 영상을 제품(PID)별로 보여줍니다. 체크하면 바로 저장됩니다.</p>
        </div>
        <label className="row">검수자 / Reviewer
          <input value={reviewer} placeholder="이름 / name" style={{ minWidth: 120 }}
            onChange={(e) => { setReviewer(e.target.value); setReviewerName(e.target.value); }} />
        </label>
      </header>

      {err && <div className="error card">오류: {err}</div>}

      <section className="filters card">
        <div className="seg">
          <button onClick={() => { setFrom(meta?.last); setTo(meta?.last); }} className={from === to && from === meta?.last ? "on" : ""}>전일</button>
          <button onClick={() => { setFrom(addDays(from, -1)); setTo(addDays(from, -1)); }}>◀ 하루 전</button>
          <button onClick={() => { setFrom(addDays(from, 1)); setTo(addDays(from, 1)); }} disabled={from >= (meta?.last || "")}>하루 뒤 ▶</button>
          <button onClick={() => { setFrom("2026-11-01"); setTo("2026-11-30"); }}>11월 전체</button>
        </div>
        <label>게시일 <input type="date" value={from} max={meta?.last} onChange={(e) => {
          const v = e.target.value;
          // 하루만 보고 있었거나 시작일이 종료일보다 뒤면 종료일도 같이 이동
          if (from === to || v > to) setTo(v);
          setFrom(v);
        }} /></label>
        <label>~ <input type="date" value={to} min={from} max={meta?.last} onChange={(e) => setTo(e.target.value)} /></label>
        <label>제품(PID)
          <select value={product} onChange={(e) => setProduct(e.target.value)}>
            <option value="">전체 ({groups.length}개 제품)</option>
            {groups.map((g) => <option key={g.id || "_none"} value={g.id || "_none"}>{g.name} ({g.rows.length})</option>)}
          </select>
        </label>
        <label className="chk"><input type="checkbox" checked={onlyTodo} onChange={(e) => setOnlyTodo(e.target.checked)} /> 미검수만</label>
        <span className="muted">영상 {int(videoCount)}개 · 검수 {int(doneCount)}개</span>
      </section>

      <section className="card">
        {loading ? <div className="empty">불러오는 중…</div> : !shown.length ? (
          <div className="empty">{from === to ? `${from}에` : `${from} ~ ${to}에`} 올라온 영상이 없습니다 {ym && meta?.first && from < meta.first ? `(데이터는 ${meta.first}부터 있음)` : ""}</div>
        ) : shown.map((g) => (
          <div key={g.id || "_none"} className="prod-group">
            <h3>{g.name} <span className="mono muted">{g.id || ""}</span> <span className="badge">{g.rows.length}개</span></h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>영상</th><th>크리에이터</th><th className="num">게시</th><th className="num">조회수</th>
                    <th className="num">GMV</th><th>리테이너 후보</th><th>재촬영 유도</th><th>BAD</th><th>메모</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map((r) => <Row key={r.video_id + (r.product_id || "")} r={r} reviewer={reviewer} onSaved={markSaved} />)}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </section>
      <p className="muted small">조회수·GMV는 게시 후 지금까지 누적입니다. 영상 하나에 제품이 여러 개면 각 제품 아래에 모두 나옵니다 (체크는 영상 단위로 공유).</p>
    </main>
  );
}
