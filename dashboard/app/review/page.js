"use client";
import { useEffect, useMemo, useState } from "react";
import { api, usd, int, tiktokUrl, addDays, getReviewer, setReviewerName } from "../../lib/client";
import { usePick, PickBox, PickBar } from "../multiopen";
import { TikTokPlayer } from "../player";
import { ProductPicker } from "../productpicker";
import { PaidBadge, costText, PaidFilter, matchPaid } from "../paidbadge";

const STAGE_LABEL = {
  candidate: "후보", contact: "컨택", contract: "계약서 요청", in_progress: "협업중",
  done: "협업완료", hold: "보류", drop: "무산",
};

// 체크박스 + 체크한 날짜
function Check({ label, checked, date, tone, onToggle }) {
  return (
    <div className="chk-cell">
      <label className={"chk" + (tone === "bad" ? " bad" : "")}>
        <input type="checkbox" checked={checked} onChange={(e) => onToggle(e.target.checked)} /> {label}
      </label>
      {checked && date && <span className={"chk-date" + (tone === "bad" ? " bad" : "")}>{date}</span>}
    </div>
  );
}

const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const cur = (r) => ({ retainer: !!r.retainer, reshoot: !!r.reshoot, bad: !!r.bad, note: r.note || "" });

// 메모 입력: 타이핑 중엔 로컬, 칸을 벗어나면 저장
function Note({ r, onSave, className = "note-input" }) {
  const [t, setT] = useState(r.note || "");
  useEffect(() => { setT(r.note || ""); }, [r.video_id, r.note]);
  return <input className={className} value={t} placeholder="메모 / note" onChange={(e) => setT(e.target.value)}
    onBlur={() => t !== (r.note || "") && onSave({ ...cur(r), note: t })} />;
}

// 리테이너 후보 / 재촬영 유도 / BAD 체크 세 개 (표와 팝업에서 같이 씀)
const Frag = ({ children }) => <>{children}</>;
function Checks({ r, onSave, Wrap = Frag }) {
  const v = cur(r);
  return <>
    <Wrap><Check label="리테이너 후보" checked={v.retainer} date={r.retainer_at} onToggle={(c) => onSave({ ...v, retainer: c })} /></Wrap>
    <Wrap><Check label="재촬영 유도" checked={v.reshoot} date={r.reshoot_at} onToggle={(c) => onSave({ ...v, reshoot: c })} /></Wrap>
    <Wrap><Check label="BAD" tone="bad" checked={v.bad} date={r.bad_at} onToggle={(c) => onSave({ ...v, bad: c })} /></Wrap>
  </>;
}
const Td = ({ children }) => <td>{children}</td>;

function Creator({ r }) {
  return <>
    {r.username ? <a href={`https://www.tiktok.com/@${r.username}`} target="_blank" rel="noreferrer">@{r.username}</a> : "-"}
    {r.retainer_stage && <div><span className="badge accent">리테이너 {STAGE_LABEL[r.retainer_stage] || r.retainer_stage}</span></div>}
    {!r.retainer_stage && r.retainer_existing ? <div><span className="badge warn">기존 협업</span></div> : null}
  </>;
}

// 한 행 = 영상 하나 (제품 그룹 안). 영상 제목을 누르면 팝업으로 재생
function Row({ r, status, onSave, onOpen, pick }) {
  return (
    <tr className={r.reviewer ? "done" : ""}>
      <PickBox r={r} pick={pick} />
      <td>
        <a href={tiktokUrl(r.username, r.video_id)} className="vtitle" title={r.title}
          onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); onOpen(r); }}>
          ▶ {r.title || r.video_id}
        </a>
        <PaidBadge r={r} />
      </td>
      <td><Creator r={r} /></td>
      <td className="num">{(r.post_time || "").slice(5, 16)}</td>
      <td className="num">{int(r.views)}</td>
      <td className="num">{usd(r.gmv)}</td>
      <Checks r={r} onSave={onSave} Wrap={Td} />
      <td><Note r={r} onSave={onSave} /></td>
      <td className="muted small status">{status || (r.reviewer ? `✓ ${r.reviewer}` : "")}</td>
    </tr>
  );
}

// 영상 팝업: 왼쪽 플레이어, 오른쪽 정보 + 체크. ←/→ 이전·다음, Esc 닫기
function Viewer({ list, idx, setIdx, statusOf, onSave }) {
  const r = list[idx];
  useEffect(() => {
    const k = (e) => {
      if (e.key === "Escape") return setIdx(null);
      const t = e.target;
      if ((t.tagName === "INPUT" && t.type !== "checkbox") || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return;
      if (e.key === "ArrowRight" && idx < list.length - 1) setIdx(idx + 1);
      if (e.key === "ArrowLeft" && idx > 0) setIdx(idx - 1);
    };
    window.addEventListener("keydown", k);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = ""; };
  }, [idx, list.length]);
  if (!r) return null;
  const save = (next) => onSave(r, next);
  return (
    <div className="modal-bg" onClick={() => setIdx(null)}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-player"><TikTokPlayer id={r.video_id} user={r.username} /></div>
        <div className="modal-side">
          <div className="modal-top">
            <span className="muted small">{idx + 1} / {list.length}</span>
            <button className="ghost" onClick={() => setIdx(null)} title="닫기 (Esc)">✕</button>
          </div>
          <h3 className="modal-title">{r.title || r.video_id}</h3>
          <div className="muted small">{r.product_name || r.product_id || ""}</div>
          <dl className="modal-info">
            <dt>크리에이터</dt><dd><Creator r={r} /></dd>
            <dt>게시</dt><dd>{(r.post_time || "").slice(0, 16)}</dd>
            <dt>조회수</dt><dd>{int(r.views)}</dd>
            <dt>GMV</dt><dd>{usd(r.gmv)}</dd>
            <dt>유/무가</dt><dd>{r.paid ? <><span className="badge paid">유가</span> {r.cost ? `비용 ${costText(r.cost)}` : "비용 미기입"}</> : <span className="muted">무가</span>}</dd>
          </dl>
          <div className="modal-checks"><Checks r={r} onSave={save} /></div>
          <Note r={r} onSave={save} className="note-input wide" />
          <div className="muted small status">{statusOf(r.video_id) || (r.reviewer ? `✓ ${r.reviewer}` : "")}</div>
          <div className="modal-nav">
            <button className="ghost" disabled={idx === 0} onClick={() => setIdx(idx - 1)}>◀ 이전</button>
            <button disabled={idx >= list.length - 1} onClick={() => setIdx(idx + 1)}>다음 ▶</button>
          </div>
          <div className="muted small">키보드 ← → 로 이동, Esc 로 닫기</div>
        </div>
      </div>
    </div>
  );
}

export default function Review() {
  const [meta, setMeta] = useState(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [product, setProduct] = useState("");
  const [onlyTodo, setOnlyTodo] = useState(false);
  const [paidF, setPaidF] = useState("");
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [reviewer, setReviewer] = useState("");
  const pick = usePick();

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
    .map((g) => ({ ...g, rows: g.rows.filter((r) => (!onlyTodo || !r.reviewer) && matchPaid(paidF, r)) }))
    .filter((g) => g.rows.length);

  const videoCount = new Set(rows.map((r) => r.video_id)).size;
  const doneCount = new Set(rows.filter((r) => r.reviewer).map((r) => r.video_id)).size;

  const [status, setStatus] = useState({});
  const [viewIdx, setViewIdx] = useState(null);
  const patch = (vid, p) => setRows((rs) => rs.map((x) => (x.video_id === vid ? { ...x, ...p } : x)));

  // 체크·메모 저장. 화면은 먼저 바꾸고(오늘 날짜 표시), 실패하면 되돌림
  async function saveReview(r, next) {
    if (!reviewer) { alert("먼저 오른쪽 위에 검수자 이름을 입력하세요 / Enter your name first"); return; }
    const vid = r.video_id;
    const before = { retainer: r.retainer, reshoot: r.reshoot, bad: r.bad, note: r.note, retainer_at: r.retainer_at, reshoot_at: r.reshoot_at, bad_at: r.bad_at };
    const t = kstToday();
    patch(vid, { retainer: next.retainer ? 1 : 0, reshoot: next.reshoot ? 1 : 0, bad: next.bad ? 1 : 0, note: next.note,
      retainer_at: next.retainer ? r.retainer_at || t : null, reshoot_at: next.reshoot ? r.reshoot_at || t : null, bad_at: next.bad ? r.bad_at || t : null });
    setStatus((s) => ({ ...s, [vid]: "저장 중…" }));
    try {
      const res = await api({ op: "review_set", video_id: vid, product_id: r.product_id, ...next, reviewer });
      const p = { reviewer };
      if ("retainer_at" in res) Object.assign(p, { retainer_at: res.retainer_at, reshoot_at: res.reshoot_at, bad_at: res.bad_at });
      if (res.created) p.retainer_stage = "candidate";
      patch(vid, p);
      setStatus((s) => ({ ...s, [vid]: res.created ? "저장 · 리테이너 등록" : "저장됨" }));
    } catch (e) {
      patch(vid, before);
      setStatus((s) => ({ ...s, [vid]: "오류: " + e.message }));
    }
  }

  // 팝업 이동 순서 = 화면에 보이는 순서 (같은 영상은 한 번만)
  const viewList = useMemo(() => {
    const seen = new Set(); const out = [];
    for (const g of shown) for (const r of g.rows) if (!seen.has(r.video_id)) { seen.add(r.video_id); out.push(r.video_id); }
    return out;
  }, [shown]);
  const byVid = useMemo(() => new Map(rows.map((r) => [r.video_id, r])), [rows]);
  const viewRows = viewList.map((v) => byVid.get(v)).filter(Boolean);

  const ym = (from || "").slice(0, 7);
  return (
    <main className="wrap">
      <header className="top">
        <div>
          <h1>일일 검수 <span className="muted">Daily review</span></h1>
          <p className="muted">게시일(post date) 기준으로 올라온 영상을 제품(PID)별로 보여줍니다. 체크하면 바로 저장됩니다.</p>
        </div>
        <label className="reviewer-box">검수자 / Reviewer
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
        <ProductPicker value={product} onChange={setProduct}
          items={groups.map((g) => ({ value: g.id || "_none", name: g.name, id: g.id || "", count: g.rows.length }))} />
        <PaidFilter value={paidF} onChange={setPaidF} />
        <label className="chk"><input type="checkbox" checked={onlyTodo} onChange={(e) => setOnlyTodo(e.target.checked)} /> 미검수만</label>
        <span className="muted count">영상 {int(videoCount)}개 · 검수 {int(doneCount)}개</span>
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
                    <th className="pick" title="여러 개 선택해서 한 번에 보기">보기</th><th>영상</th><th>크리에이터</th><th className="num">게시</th><th className="num">조회수</th>
                    <th className="num">GMV</th><th>리테이너 후보</th><th>재촬영 유도</th><th>BAD</th><th>메모</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map((r) => <Row key={r.video_id + (r.product_id || "")} r={r} status={status[r.video_id]} onSave={(n) => saveReview(r, n)} onOpen={(x) => setViewIdx(viewList.indexOf(x.video_id))} pick={pick} />)}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </section>
      <PickBar pick={pick} />
      {viewIdx !== null && <Viewer list={viewRows} idx={viewIdx} setIdx={setViewIdx} statusOf={(v) => status[v]} onSave={saveReview} />}
      <p className="muted small">영상 제목을 누르면 팝업으로 재생되고 거기서 바로 체크할 수 있습니다. "보기" 칸을 여러 개(최대 10개) 체크하고 아래 버튼을 누르면 한 창에서 모아 볼 수 있습니다. 조회수·GMV는 게시 후 지금까지 누적입니다. 영상 하나에 제품이 여러 개면 각 제품 아래에 모두 나옵니다 (체크는 영상 단위로 공유).</p>
    </main>
  );
}
