"use client";
import { useEffect, useMemo, useState } from "react";
import { api, usd, int, tiktokUrl } from "../lib/client";
import { usePick, PickBox, PickBar } from "./multiopen";
import { useOwnerFilter, OwnerSelect } from "./ownerfilter";
import { ProductPicker } from "./productpicker";
import { PaidBadge, PaidFilter, matchPaid } from "./paidbadge";
const ownerOf = (r) => r.reviewer || "";

// 재촬영 진행: 요청 전 → 요청함 → 재촬영 완료 (+ 안 함)
const STATUS = [
  { key: "todo", label: "요청 전", en: "To do" },
  { key: "requested", label: "요청함", en: "Requested" },
  { key: "done", label: "재촬영 완료", en: "Reshot" },
  { key: "skip", label: "안 함", en: "Skip" },
];
const today = () => new Date(Date.now() - 8 * 3600e3).toISOString().slice(0, 10);

function ReshootRow({ r, onSaved, pick }) {
  const [st, setSt] = useState(r.reshoot_status || "todo");
  const [on, setOn] = useState(r.reshoot_on || "");
  const [msg, setMsg] = useState("");
  async function save(nextSt, nextOn) {
    setSt(nextSt); setOn(nextOn); setMsg("저장 중…");
    try {
      await api({ op: "reshoot_save", video_id: r.video_id, reshoot_status: nextSt, reshoot_on: nextOn });
      setMsg("저장됨");
      onSaved(r.video_id, { reshoot_status: nextSt, reshoot_on: nextOn });
    } catch (e) { setMsg("오류: " + e.message); }
  }
  return (
    <tr>
      <PickBox r={r} pick={pick} />
      <td>
        <a href={tiktokUrl(r.username, r.video_id)} target="_blank" rel="noreferrer" className="vtitle" title={r.title}>{r.title || r.video_id}</a>
        <PaidBadge r={r} />
        <div className="muted small">{(r.post_time || "").slice(0, 10)} 게시</div>
      </td>
      <td>{r.username ? <a href={`https://www.tiktok.com/@${r.username}`} target="_blank" rel="noreferrer">@{r.username}</a> : "-"}</td>
      <td className="small">{r.product_name || r.pid || "-"}</td>
      <td className="num small">{int(r.views)} 조회<br />{usd(r.gmv)}</td>
      <td className="small"><span className="badge accent">{r.reshoot_at || "-"}</span></td>
      <td>
        <div className="stages">
          {STATUS.map((s) => (
            <button key={s.key} className={"ghost" + (st === s.key ? " on" : "")}
              onClick={() => save(s.key, s.key === "requested" && !on ? today() : on)}>{s.label}</button>
          ))}
        </div>
      </td>
      <td><input type="date" value={on} onChange={(e) => save(st, e.target.value)} /></td>
      <td className="small">{r.note || ""}</td>
      <td className="muted small status">{msg || (r.reviewer ? `담당 ${r.reviewer}` : "")}</td>
    </tr>
  );
}

const BAD_COLS = ["영상", "크리에이터", "제품", "성과", "체크일", "메모", "담당"];

export default function Flagged({ kind }) {
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState("open");
  const [product, setProduct] = useState("");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const pick = usePick();

  useEffect(() => {
    setLoading(true); setErr("");
    api({ op: "flagged", kind }).then((d) => setRows(d.rows || [])).catch((e) => setErr(e.message))
      .finally(() => setLoading(false));
  }, [kind]);

  const products = useMemo(() => {
    const m = new Map();
    for (const r of rows) if (r.pid) m.set(r.pid, r.product_name || r.pid);
    return [...m.entries()];
  }, [rows]);

  const counts = useMemo(() => {
    const c = {};
    for (const r of rows) { const k = r.reshoot_status || "todo"; c[k] = (c[k] || 0) + 1; }
    return c;
  }, [rows]);

  const of = useOwnerFilter(rows, ownerOf);
  const [paidF, setPaidF] = useState("");
  const shown = rows.filter((r) => {
    if (!of.match(r) || !matchPaid(paidF, r)) return false;
    if (product && r.pid !== product) return false;
    if (kind === "bad") return true;
    const st = r.reshoot_status || "todo";
    return filter === "all" || (filter === "open" ? ["todo", "requested"].includes(st) : st === filter);
  });

  function onSaved(vid, v) { setRows((rs) => rs.map((r) => (r.video_id === vid ? { ...r, ...v } : r))); }

  return (
    <main className="wrap">
      <header className="top">
        <div>
          {kind === "bad" ? <>
            <h1>BAD <span className="muted">Bad videos</span></h1>
            <p className="muted">일일 검수에서 'BAD'로 체크한 영상입니다.</p>
          </> : <>
            <h1>재촬영 <span className="muted">Reshoot</span></h1>
            <p className="muted">일일 검수에서 '재촬영 유도'로 체크한 영상입니다. 진행 단계를 누르면 바로 저장됩니다.</p>
          </>}
        </div>
      </header>
      {err && <div className="error card">오류: {err}</div>}

      <section className="filters card">
        {kind === "reshoot" && (
          <div className="seg">
            <button className={filter === "open" ? "on" : ""} onClick={() => setFilter("open")}>진행 중</button>
            {STATUS.map((s) => (
              <button key={s.key} className={filter === s.key ? "on" : ""} onClick={() => setFilter(s.key)}>
                {s.label}<span className="stage-count">{counts[s.key] || 0}</span>
              </button>
            ))}
            <button className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>전체</button>
          </div>
        )}
        <ProductPicker label="제품" value={product} onChange={setProduct}
          items={products.map(([id, name]) => ({ value: id, name, id, count: rows.filter((r) => r.pid === id).length }))} />
        <OwnerSelect f={of} label="담당자(검수자)" />
        <PaidFilter value={paidF} onChange={setPaidF} />
        <span className="muted">{int(shown.length)}개</span>
      </section>

      <section className="card">
        {loading ? <div className="empty">불러오는 중…</div> : (
          <div className="table-wrap">
            <table>
              <thead>
                {kind === "reshoot"
                  ? <tr><th className="pick">보기</th><th>영상</th><th>크리에이터</th><th>제품</th><th className="num">성과</th><th>체크일</th><th>진행</th><th>요청일</th><th>메모</th><th></th></tr>
                  : <tr><th className="pick">보기</th>{BAD_COLS.map((c) => <th key={c} className={c === "성과" ? "num" : ""}>{c}</th>)}</tr>}
              </thead>
              <tbody>
                {kind === "reshoot"
                  ? shown.map((r) => <ReshootRow key={r.video_id} r={r} onSaved={onSaved} pick={pick} />)
                  : shown.map((r) => (
                    <tr key={r.video_id}>
                      <PickBox r={r} pick={pick} />
                      <td>
                        <a href={tiktokUrl(r.username, r.video_id)} target="_blank" rel="noreferrer" className="vtitle" title={r.title}>{r.title || r.video_id}</a>
                        <PaidBadge r={r} />
                        <div className="muted small">{(r.post_time || "").slice(0, 10)} 게시</div>
                      </td>
                      <td>{r.username ? <a href={`https://www.tiktok.com/@${r.username}`} target="_blank" rel="noreferrer">@{r.username}</a> : "-"}</td>
                      <td className="small">{r.product_name || r.pid || "-"}</td>
                      <td className="num small">{int(r.views)} 조회<br />{usd(r.gmv)}</td>
                      <td className="small"><span className="badge warn" style={{ color: "var(--bad)", background: "var(--bad-soft)" }}>{r.bad_at || "-"}</span></td>
                      <td className="small">{r.note || ""}</td>
                      <td className="muted small">{r.reviewer || ""}</td>
                    </tr>
                  ))}
                {!shown.length && <tr><td colSpan={10} className="empty">해당하는 영상이 없습니다</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <PickBar pick={pick} />
    </main>
  );
}
