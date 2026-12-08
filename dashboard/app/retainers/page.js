"use client";
import { useEffect, useMemo, useState } from "react";
import { api, usd, int, tiktokUrl, getReviewer } from "../../lib/client";
import { useOwnerFilter, OwnerSelect } from "../ownerfilter";

// 담당자: 직접 입력한 값이 없으면 리테이너 후보로 체크한 검수자
const ownerOf = (r) => r.owner || r.created_by || "";

// 진행 순서: 후보 → 컨택 → 계약서 요청 → 협업중 → 협업완료  (+ 보류, 무산)
const STAGES = [
  { key: "candidate", label: "후보", en: "Candidate" },
  { key: "contact", label: "컨택", en: "Contacted" },
  { key: "contract", label: "계약서 요청", en: "Contract sent" },
  { key: "in_progress", label: "협업중", en: "In progress" },
  { key: "done", label: "협업완료", en: "Done" },
  { key: "hold", label: "보류", en: "On hold" },
  { key: "drop", label: "무산", en: "Dropped" },
];
const LABEL = Object.fromEntries(STAGES.map((s) => [s.key, s.label]));
const today = () => new Date(Date.now() - 8 * 3600e3).toISOString().slice(0, 10);

function Card({ r, onSaved }) {
  const [v, setV] = useState({ stage: r.stage, contacted_on: r.contacted_on || "", existing: !!r.existing,
    owner: ownerOf(r), note: r.note || "" });
  const [state, setState] = useState("");
  async function save(next) {
    const n = { ...v, ...next };
    setV(n); setState("저장 중…");
    try {
      await api({ op: "retainer_save", id: r.id, ...n });
      setState("저장됨");
      onSaved(r.id, n);
    } catch (e) { setState("오류: " + e.message); }
  }
  return (
    <tr>
      <td>
        <a href={`https://www.tiktok.com/@${r.username}`} target="_blank" rel="noreferrer"><b>@{r.username}</b></a>
        {r.video_id && (
          <div className="small">
            <a href={tiktokUrl(r.username, r.video_id)} target="_blank" rel="noreferrer" className="vtitle" title={r.video_title}>
              {r.video_title || r.video_id}
            </a>
          </div>
        )}
        {r.product_name && <div className="muted small">{r.product_name}</div>}
        {r.created_at && <div><span className="badge accent">후보 체크 {new Date((r.created_at + 9 * 3600) * 1000).toISOString().slice(0, 10)}</span></div>}
      </td>
      <td className="num small">{r.views != null ? <>{int(r.views)} 조회<br />{usd(r.gmv)}</> : "-"}</td>
      <td>
        <div className="stages">
          {STAGES.map((s) => (
            <button key={s.key} className={"ghost" + (v.stage === s.key ? " on" : "")}
              onClick={() => save({ stage: s.key, contacted_on: s.key === "contact" && !v.contacted_on ? today() : v.contacted_on })}>
              {s.label}
            </button>
          ))}
        </div>
      </td>
      <td>
        <label className="chk">
          <input type="checkbox" checked={!!v.contacted_on}
            onChange={(e) => save({ contacted_on: e.target.checked ? today() : "" })} /> 컨택함
        </label>
        <input type="date" value={v.contacted_on} onChange={(e) => save({ contacted_on: e.target.value })} />
      </td>
      <td>
        <label className="chk"><input type="checkbox" checked={v.existing} onChange={(e) => save({ existing: e.target.checked })} /> 이미 협업 중</label>
      </td>
      <td><input value={v.owner} placeholder="담당자" style={{ width: 80, minWidth: 0 }} onChange={(e) => setV({ ...v, owner: e.target.value })}
        onBlur={() => v.owner !== ownerOf(r) && save({})} /></td>
      <td><input className="note-input" value={v.note} placeholder="메모" onChange={(e) => setV({ ...v, note: e.target.value })}
        onBlur={() => v.note !== (r.note || "") && save({})} /></td>
      <td className="muted small status">{state || (r.created_by ? `등록 ${r.created_by}` : "")}</td>
    </tr>
  );
}

export default function Retainers() {
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState("active");
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const [add, setAdd] = useState({ username: "", existing: false, note: "" });

  const load = () => api({ op: "retainers" }).then((d) => setRows(d.rows || [])).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const counts = useMemo(() => {
    const c = {};
    for (const r of rows) c[r.stage] = (c[r.stage] || 0) + 1;
    return c;
  }, [rows]);

  const of = useOwnerFilter(rows, ownerOf);
  const shown = rows.filter((r) => of.match(r) &&
    (filter === "all" || (filter === "active" ? !["done", "drop"].includes(r.stage) : r.stage === filter)) &&
    (!q || (r.username || "").toLowerCase().includes(q.toLowerCase().replace(/^@/, ""))));

  function onSaved(id, n) { setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...n } : r))); }

  async function addOne(e) {
    e.preventDefault();
    if (!add.username.trim()) return;
    try {
      await api({ op: "retainer_save", ...add, stage: "candidate", created_by: getReviewer() });
      setAdd({ username: "", existing: false, note: "" });
      load();
    } catch (e2) { setErr(e2.message); }
  }

  return (
    <main className="wrap">
      <header className="top">
        <div>
          <h1>리테이너 계약 <span className="muted">Retainers</span></h1>
          <p className="muted">일일 검수에서 '리테이너 후보'로 체크하면 여기에 자동 등록됩니다. 단계 버튼을 누르면 바로 저장됩니다.</p>
        </div>
      </header>
      {err && <div className="error card">오류: {err}</div>}

      <section className="filters card">
        <div className="seg">
          <button className={filter === "active" ? "on" : ""} onClick={() => setFilter("active")}>진행 중</button>
          {STAGES.map((s) => (
            <button key={s.key} className={filter === s.key ? "on" : ""} onClick={() => setFilter(s.key)}>
              {s.label}<span className="stage-count">{counts[s.key] || 0}</span>
            </button>
          ))}
          <button className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>전체</button>
        </div>
        <OwnerSelect f={of} />
        <input placeholder="크리에이터 검색" value={q} onChange={(e) => setQ(e.target.value)} />
      </section>

      <section className="card">
        <form onSubmit={addOne} className="row" style={{ marginBottom: 12, flexWrap: "wrap" }}>
          <b>직접 추가</b>
          <input placeholder="@크리에이터" value={add.username} onChange={(e) => setAdd({ ...add, username: e.target.value })} />
          <label className="chk"><input type="checkbox" checked={add.existing} onChange={(e) => setAdd({ ...add, existing: e.target.checked })} /> 이미 협업 중</label>
          <input placeholder="메모" value={add.note} onChange={(e) => setAdd({ ...add, note: e.target.value })} />
          <button type="submit" disabled={!add.username.trim()}>추가</button>
        </form>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>크리에이터 / 영상</th><th className="num">성과</th><th>단계</th><th>컨택</th><th>기존 협업</th><th>담당</th><th>메모</th><th></th></tr>
            </thead>
            <tbody>
              {shown.map((r) => <Card key={r.id} r={r} onSaved={onSaved} />)}
              {!shown.length && <tr><td colSpan={8} className="empty">해당 단계에 크리에이터가 없습니다</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      <p className="muted small">단계: 후보 → 컨택 → 계약서 요청 → 협업중 → 협업완료 (그 밖에 보류·무산). 협업완료·무산은 '진행 중'에서 빠집니다. 같은 크리에이터에게 진행 중인 건이 있으면 검수 화면에 표시됩니다.</p>
    </main>
  );
}
