"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CHANNELS, GROUPS, MAX_ROWS, toBoardRows, usd, type BoardRow, type Requested, type Similar, type Upload } from "@/lib/af";
import { previewRequest, submitRequest, unmarkRequested } from "@/app/(app)/uploads/actions";

type Sort = "d" | "dn" | "c" | "h";
type Preview = { rows: BoardRow[]; next: number | null; similar: Similar[][]; note: string; done: number | null; written: string[][] };

const count = (list: Upload[], f: (u: Upload) => string) => {
  const m = new Map<string, number>();
  list.forEach((u) => m.set(f(u), (m.get(f(u)) || 0) + 1));
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};

export default function UploadsBoard({ uploads, requested, loadedAt }: { uploads: Upload[]; requested: Requested; loadedAt: string }) {
  const router = useRouter();
  const months = useMemo(() => [...new Set(uploads.map((u) => u.d.slice(0, 7)))].sort().reverse(), [uploads]);
  const [mon, setMon] = useState(months.includes("2026-11") ? "2026-11" : months[0] || "");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [paid, setPaid] = useState<"" | "y" | "n">("");
  const [mgr, setMgr] = useState("");
  const [prod, setProd] = useState("");
  const [q, setQ] = useState("");
  const [state, setState] = useState<"" | "todo" | "done">("");
  const [sort, setSort] = useState<Sort>("d");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [pv, setPv] = useState<Preview | null>(null);
  const [busy, start] = useTransition();

  const can = (u: Upload) => u.paid && (u.c || 0) > 0 && !requested[u.k];
  const inMonth = useMemo(() => uploads.filter((u) => !mon || u.d.startsWith(mon)), [uploads, mon]);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase().replace(/^@/, "");
    const list = inMonth.filter(
      (u) =>
        (!from || u.d >= from) &&
        (!to || u.d <= to) &&
        (!paid || u.paid === (paid === "y")) &&
        (!mgr || u.m === mgr) &&
        (!prod || u.p === prod) &&
        (!needle || u.h.includes(needle)) &&
        (!state || (state === "done" ? !!requested[u.k] : u.paid && (u.c || 0) > 0 && !requested[u.k])),
    );
    const by: Record<Sort, (a: Upload, b: Upload) => number> = {
      d: (a, b) => a.d.localeCompare(b.d) || a.h.localeCompare(b.h),
      dn: (a, b) => b.d.localeCompare(a.d) || a.h.localeCompare(b.h),
      c: (a, b) => (b.c || 0) - (a.c || 0),
      h: (a, b) => a.h.localeCompare(b.h) || a.d.localeCompare(b.d),
    };
    return list.sort(by[sort]);
  }, [inMonth, from, to, paid, mgr, prod, q, state, sort, requested]);

  const picked = uploads.filter((u) => sel.has(u.k) && can(u));
  const selectable = rows.filter(can);
  const allOn = selectable.length > 0 && selectable.every((u) => sel.has(u.k));
  const toggle = (k: string, on: boolean) => setSel((s) => { const n = new Set(s); on ? n.add(k) : n.delete(k); return n; });
  const reset = () => { setFrom(""); setTo(""); setPaid(""); setMgr(""); setProd(""); setQ(""); setState(""); };
  const filtered = !!(from || to || paid || mgr || prod || q || state);

  const openPreview = () => {
    const board = toBoardRows(picked);
    if (!board.length) return;
    if (board.length > MAX_ROWS) return setPv({ rows: [], next: null, similar: [], note: `한 번에 ${MAX_ROWS}줄까지 신청할 수 있습니다. 지금 ${board.length}줄이니 선택을 줄여 주세요.`, done: null, written: [] });
    setPv({ rows: board, next: null, similar: [], note: "", done: null, written: [] });
    start(async () => {
      const res = await previewRequest(board.map((r) => ({ payee: r.payee, month: r.date.slice(0, 7) })));
      setPv((p) => (p ? ("error" in res ? { ...p, note: res.error } : { ...p, next: res.next, similar: res.similar }) : p));
    });
  };
  const edit = (i: number, f: keyof BoardRow, v: string) => setPv((p) => (p ? { ...p, rows: p.rows.map((r, j) => (j === i ? { ...r, [f]: f === "amount" ? Number(v) : v } : r)) } : p));
  const drop = (i: number) => {
    if (!pv) return;
    const gone = new Set(pv.rows[i].keys);
    setSel((s) => new Set([...s].filter((k) => !gone.has(k))));
    setPv({ ...pv, rows: pv.rows.filter((_, j) => j !== i), similar: pv.similar.filter((_, j) => j !== i) });
  };
  const submit = () => {
    if (!pv) return;
    start(async () => {
      const res = await submitRequest(pv.rows);
      if ("error" in res) return setPv((p) => (p ? { ...p, note: res.error } : p));
      setSel(new Set());
      setPv((p) => (p ? { ...p, done: res.first, written: res.written, note: "" } : p));
      router.refresh();
    });
  };

  const cost = rows.reduce((a, u) => a + (u.c || 0), 0);
  const stats: [string, string][] = [
    [`${rows.length}건`, "업로드 영상"],
    [`${new Set(rows.map((u) => u.h)).size}명`, "인플루언서"],
    [`${rows.filter((u) => u.paid).length}건`, "유가"],
    [`${rows.filter((u) => !u.paid).length}건`, "무가"],
    [usd(Math.round(cost)), "비용 합계"],
    [`${rows.filter((u) => requested[u.k]).length}건`, "신청됨"],
  ];

  return (
    <div className="af">
      <div className="af-stats">
        {stats.map(([b, s]) => (
          <div key={s} className="af-stat">
            <b>{b}</b>
            <span>{s}</span>
          </div>
        ))}
      </div>

      <div className="card af-filters">
        <div className="af-grid">
          <label className="field">
            <span>월</span>
            <select value={mon} onChange={(e) => { setMon(e.target.value); setFrom(""); setTo(""); setMgr(""); setProd(""); }}>
              <option value="">전체 기간</option>
              {months.map((m) => (
                <option key={m} value={m}>{`${m.slice(0, 4)}년 ${Number(m.slice(5))}월`}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>업로드일 (부터)</span>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="field">
            <span>업로드일 (까지)</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label className="field">
            <span>인플루언서</span>
            <input type="search" placeholder="핸들 검색" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <label className="field">
            <span>제품</span>
            <select value={prod} onChange={(e) => setProd(e.target.value)}>
              <option value="">전체</option>
              {count(inMonth, (u) => u.p).map(([v, n]) => (
                <option key={v} value={v}>{`${v} (${n})`}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>담당자</span>
            <select value={mgr} onChange={(e) => setMgr(e.target.value)}>
              <option value="">전체</option>
              {count(inMonth, (u) => u.m).map(([v, n]) => (
                <option key={v} value={v}>{`${v} (${n})`}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>유가/무가</span>
            <select value={paid} onChange={(e) => setPaid(e.target.value as "" | "y" | "n")}>
              <option value="">전체</option>
              <option value="y">유가</option>
              <option value="n">무가</option>
            </select>
          </label>
          <label className="field">
            <span>신청 상태</span>
            <select value={state} onChange={(e) => setState(e.target.value as "" | "todo" | "done")}>
              <option value="">전체</option>
              <option value="todo">신청 전 (유가·비용 있음)</option>
              <option value="done">신청됨</option>
            </select>
          </label>
          <label className="field">
            <span>정렬</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="d">업로드일 순</option>
              <option value="dn">최근 업로드 순</option>
              <option value="c">비용 높은 순</option>
              <option value="h">핸들 순</option>
            </select>
          </label>
        </div>
        <div className="row small muted">
          <span>{loadedAt} 시트 기준</span>
          <button type="button" className="btn btn-sm" onClick={() => router.refresh()}>시트 새로 불러오기</button>
          {filtered && <button type="button" className="btn btn-sm btn-ghost" onClick={reset}>필터 지우기</button>}
        </div>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th><input type="checkbox" aria-label="이 화면 전체 선택" checked={allOn} onChange={(e) => setSel((s) => { const n = new Set(s); selectable.forEach((u) => (e.target.checked ? n.add(u.k) : n.delete(u.k))); return n; })} /></th>
              <th>업로드일</th>
              <th>인플루언서</th>
              <th>제품</th>
              <th>담당자</th>
              <th>구분</th>
              <th>회차</th>
              <th className="right">비용</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 1500).map((u) => (
              <tr key={u.k}>
                <td>
                  {requested[u.k] ? (
                    <span className="pill pill-ok" title={`${requested[u.k].by} · 관리보드 ${requested[u.k].row}행`}>신청됨</span>
                  ) : can(u) ? (
                    <input type="checkbox" aria-label={`${u.h} 선택`} checked={sel.has(u.k)} onChange={(e) => toggle(u.k, e.target.checked)} />
                  ) : null}
                </td>
                <td className="nowrap">{`${Number(u.d.slice(5, 7))}/${Number(u.d.slice(8))}`}</td>
                <td>{u.l ? <a className="strong" href={u.l} target="_blank" rel="noopener noreferrer">@{u.h}</a> : <span className="strong">@{u.h} <span className="muted small">링크 없음</span></span>}</td>
                <td>{u.p}</td>
                <td className="nowrap">{u.m}</td>
                <td><span className={`pill ${u.paid ? "pill-warn" : "pill-neutral"}`}>{u.paid ? "유가" : "무가"}</span></td>
                <td>{u.r}</td>
                <td className="right nowrap">{usd(u.c)}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr><td colSpan={8} className="muted">{uploads.length ? "조건에 맞는 건이 없습니다." : "불러온 내용이 없습니다."}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {rows.length > 1500 && <p className="hint">처음 1,500건만 표시했습니다. 필터를 좁혀 주세요.</p>}

      {pv && (
        <div className="card af-pv">
          <h2>{pv.done ? `관리보드 ${pv.done}행부터 ${pv.rows.length}줄 입력했습니다` : `관리보드에 넣을 줄 ${pv.rows.length}개 · 합계 ${usd(pv.rows.reduce((a, r) => a + (r.amount || 0), 0))}`}</h2>
          {!pv.done && pv.rows.length > 0 && (
            <p className="muted small">「북미유럽」 탭 {pv.next ? `${pv.next}행부터` : "빈 행을 찾는 중…"} 입력합니다. 분류코드·환율·원화금액·주차는 시트 수식이 채웁니다. 칸을 고칠 수 있습니다.</p>
          )}
          {pv.rows.length > 0 && (
            <div className="af-scroll">
              <table className="table">
                <thead>
                  <tr><th>이름</th><th>집행일</th><th>채널명</th><th>거래처명</th><th>금액(USD)</th><th>비고</th><th>제품군</th><th></th></tr>
                </thead>
                <tbody>
                  {pv.rows.map((r, i) => {
                    const sim = pv.similar[i] || [];
                    const w = pv.written[i];
                    return (
                      <tr key={r.keys[0]}>
                        <td><input aria-label="이름" disabled={!!pv.done} value={r.name} onChange={(e) => edit(i, "name", e.target.value)} className="w-s" /></td>
                        <td><input aria-label="집행일" disabled={!!pv.done} type="date" value={r.date} onChange={(e) => edit(i, "date", e.target.value)} /></td>
                        <td><select aria-label="채널명" disabled={!!pv.done} value={r.channel} onChange={(e) => edit(i, "channel", e.target.value)}>{CHANNELS.map((c) => <option key={c}>{c}</option>)}</select></td>
                        <td><input aria-label="거래처명" disabled={!!pv.done} value={r.payee} onChange={(e) => edit(i, "payee", e.target.value)} /></td>
                        <td><input aria-label="금액" disabled={!!pv.done} type="number" step="0.01" value={Number.isFinite(r.amount) ? r.amount : ""} onChange={(e) => edit(i, "amount", e.target.value)} className="w-s" /></td>
                        <td><input aria-label="비고" disabled={!!pv.done} value={r.note} onChange={(e) => edit(i, "note", e.target.value)} className="w-l" /></td>
                        <td><select aria-label="제품군" disabled={!!pv.done} value={r.group} onChange={(e) => edit(i, "group", e.target.value)}>{GROUPS.map((c) => <option key={c}>{c}</option>)}</select></td>
                        <td className="small nowrap">
                          {pv.done ? (
                            <span className="pill pill-ok">{pv.done + i}행{w && w[12] ? ` · ₩${String(w[12]).trim()}` : ""}</span>
                          ) : (
                            <>
                              {sim.length > 0 && <span className="pill pill-warn" title={sim.map((s) => `${s.row}행 ${s.date} ${s.name} ${s.amount} ${s.note}`).join("\n")}>이미 {sim.length}줄 있음 · {sim[0].row}행</span>}{" "}
                              <button type="button" className="btn btn-sm btn-ghost" onClick={() => drop(i)}>빼기</button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {!pv.done && pv.similar.some((s) => s && s.length) && (
            <div className="alert alert-warn">노란 표시가 있는 줄은 관리보드에 같은 달, 같은 핸들이 이미 적혀 있습니다. 표시에 마우스를 올리면 그 줄 내용이 보입니다. 중복이면 "빼기"를 눌러 주세요.</div>
          )}
          {pv.done && pv.written.some((w) => w && !String(w[11] || "").trim()) && (
            <div className="alert alert-warn">환율이 비어 있는 줄이 있습니다. 집행일이 주말이면 관리보드에서 금요일로 바꿔 주세요.</div>
          )}
          {pv.note && <div className="alert alert-warn">{pv.note}</div>}
          <div className="row">
            {pv.done ? (
              <button type="button" className="btn btn-primary" onClick={() => setPv(null)}>닫기</button>
            ) : (
              <>
                <button type="button" className="btn btn-primary" disabled={busy || !pv.next || !pv.rows.length} onClick={submit}>{busy && pv.next ? "입력 중…" : "확인하고 관리보드에 입력"}</button>
                <button type="button" className="btn" disabled={busy} onClick={() => setPv(null)}>취소</button>
              </>
            )}
          </div>
        </div>
      )}

      {picked.length > 0 && !pv && (
        <div className="af-bar">
          <span>{picked.length}건 선택 · {usd(picked.reduce((a, u) => a + (u.c || 0), 0))}</span>
          <span className="row">
            <button type="button" className="af-clear" onClick={() => setSel(new Set())}>선택 해제</button>
            <button type="button" className="btn af-go" onClick={openPreview}>마케팅비 신청</button>
          </span>
        </div>
      )}
      {state === "done" && rows.some((u) => requested[u.k]) && (
        <p className="hint">
          잘못 표시된 건이 있으면{" "}
          <button type="button" className="af-link" disabled={busy} onClick={() => start(async () => { await unmarkRequested(rows.filter((u) => requested[u.k]).map((u) => u.k)); router.refresh(); })}>
            이 화면의 신청됨 표시 지우기
          </button>
          를 누르세요. 관리보드에 입력된 줄은 지워지지 않습니다.
        </p>
      )}
    </div>
  );
}
