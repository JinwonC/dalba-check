"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CHANNEL_GROUPS, CURRENCIES, GROUPS, ITEMS, MAX_ROWS, productGroup, toBoardRows, usd, type BoardRow, type Requested, type Similar, type Upload } from "@/lib/af";
import { previewRequest, submitRequest, unmarkRequested } from "@/app/(app)/uploads/actions";

type Col = "d" | "h" | "p" | "m" | "paid" | "r" | "c";
type Preview = { rows: BoardRow[]; next: number | null; similar: Similar[][]; note: string; done: number | null; written: string[][] };

const COLS: [Col, string][] = [["d", "업로드일"], ["h", "인플루언서"], ["p", "제품"], ["m", "담당자"], ["paid", "구분"], ["r", "회차"], ["c", "비용"]];
const MAP_KEY = "af-product-groups";

const count = (list: Upload[], f: (u: Upload) => string) => {
  const m = new Map<string, number>();
  list.forEach((u) => m.set(f(u), (m.get(f(u)) || 0) + 1));
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};
const itemLabel = (name: string) => {
  const it = ITEMS.find((x) => x.name === name);
  return it ? `${it.code} · ${it.kind}` : "";
};

export default function UploadsBoard({ uploads, requested: saved, loadedAt }: { uploads: Upload[]; requested: Requested; loadedAt: string }) {
  const router = useRouter();
  // Marks cancelled in this browser disappear at once; the save runs in the background.
  const [gone, setGone] = useState<Record<string, string>>({});
  const requested = useMemo(() => {
    const out: Requested = {};
    for (const k in saved) if (gone[k] !== saved[k].at) out[k] = saved[k];
    return out;
  }, [saved, gone]);
  const months = useMemo(() => [...new Set(uploads.map((u) => u.d.slice(0, 7)))].sort().reverse(), [uploads]);
  const [mon, setMon] = useState(months.includes("2026-11") ? "2026-11" : months[0] || "");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [paid, setPaid] = useState<"" | "y" | "n">("");
  const [mgr, setMgr] = useState("");
  const [prods, setProds] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [state, setState] = useState<"" | "todo" | "done" | "missing">("");
  const [sort, setSort] = useState<{ col: Col; desc: boolean }>({ col: "d", desc: false });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [pv, setPv] = useState<Preview | null>(null);
  const [groupMap, setGroupMap] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();
  // Board rows found for each requested creator + month ("handle|YYYY-MM"); "err" when the check failed.
  const [onBoard, setOnBoard] = useState<Record<string, Similar[] | "err">>({});
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState("");
  const drag = useRef<null | boolean>(null);
  const skip = useRef(false);
  const pvBox = useRef<HTMLDivElement>(null);
  const pvOpen = !!pv;
  useEffect(() => {
    if (pvOpen) pvBox.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [pvOpen]);

  // Product → 제품군 choices are remembered in this browser.
  useEffect(() => {
    try {
      setGroupMap(JSON.parse(localStorage.getItem(MAP_KEY) || "{}"));
    } catch {}
  }, []);
  useEffect(() => {
    const up = () => {
      drag.current = null;
      setTimeout(() => (skip.current = false), 80);
    };
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, []);
  const pairOf = (u: Upload) => `${u.h}|${u.d.slice(0, 7)}`;
  /** Looks the requested uploads of the chosen month up on the board itself. */
  const checkBoard = async (force: boolean) => {
    const pairs = [...new Set(uploads.filter((u) => requested[u.k] && (!mon || u.d.startsWith(mon))).map(pairOf))].filter((p) => force || !(p in onBoard));
    if (!pairs.length) return;
    setChecking(true);
    const found: Record<string, Similar[] | "err"> = {};
    for (let i = 0; i < pairs.length; i += MAX_ROWS) {
      const part = pairs.slice(i, i + MAX_ROWS);
      const res = await previewRequest(part.map((p) => ({ payee: p.split("|")[0], month: p.split("|")[1] })));
      part.forEach((p, j) => (found[p] = "error" in res ? "err" : res.similar[j] || []));
    }
    setOnBoard((cur) => ({ ...cur, ...found }));
    setChecking(false);
  };
  const reqSig = uploads.filter((u) => requested[u.k] && (!mon || u.d.startsWith(mon))).map((u) => u.k).join(",");
  useEffect(() => {
    checkBoard(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reqSig]);
  const boardState = (u: Upload): "wait" | "err" | "ok" | "moved" | "none" => {
    const f = onBoard[pairOf(u)];
    if (f === undefined) return "wait";
    if (f === "err") return "err";
    if (!f.length) return "none";
    return f.some((x) => x.row === requested[u.k].row) ? "ok" : "moved";
  };
  /** Clears the marks of the checked requests, and of the other uploads summed into the same board rows. */
  const cancelPicked = () => {
    const hit = new Set(pickedDone.map((u) => `${requested[u.k].row}|${requested[u.k].at}`));
    const keys = Object.keys(requested).filter((k) => hit.has(`${requested[k].row}|${requested[k].at}`));
    const left = [...new Set(pickedDone.filter((u) => boardState(u) !== "none").map((u) => requested[u.k].row))].sort((x, y) => x - y);
    const before = gone;
    setGone((g) => ({ ...g, ...Object.fromEntries(keys.map((k) => [k, requested[k].at])) }));
    setSel(new Set());
    setNotice(`신청 ${pickedDone.length}건을 취소했습니다. ` + (left.length ? `관리보드 「북미유럽」 탭의 줄은 그대로 남아 있으니 시트에서 직접 지워 주세요: ${left.join(", ")}행` : "관리보드에는 해당 줄이 없어 더 할 일이 없습니다."));
    unmarkRequested(keys).catch(() => {
      setGone(before);
      setNotice("취소를 저장하지 못했습니다. 잠시 뒤 다시 해 주세요.");
    });
  };
  const groupOf = (p: string) => (GROUPS.includes(groupMap[p]) ? groupMap[p] : productGroup(p));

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
        (!prods.size || prods.has(u.p)) &&
        (!needle || u.h.includes(needle)) &&
        (!state || (state === "done" ? !!requested[u.k] : state === "missing" ? !!requested[u.k] && Array.isArray(onBoard[pairOf(u)]) && !(onBoard[pairOf(u)] as Similar[]).length : u.paid && (u.c || 0) > 0 && !requested[u.k])),
    );
    const val = (u: Upload): string | number => (sort.col === "c" ? u.c ?? -1 : sort.col === "paid" ? (u.paid ? 0 : 1) : sort.col === "r" ? Number(u.r) || 0 : u[sort.col]);
    return list.sort((a, b) => {
      const x = val(a);
      const y = val(b);
      const n = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "ko");
      return (sort.desc ? -n : n) || a.d.localeCompare(b.d) || a.h.localeCompare(b.h);
    });
  }, [inMonth, from, to, paid, mgr, prods, q, state, sort, requested, onBoard]);

  const picked = uploads.filter((u) => sel.has(u.k) && can(u));
  const pickedDone = uploads.filter((u) => sel.has(u.k) && requested[u.k]);
  // The header box picks requests when the list is filtered to them, otherwise uploads still to request.
  const selectable = rows.filter(state === "done" || state === "missing" ? (u) => !!requested[u.k] : can);
  const allOn = selectable.length > 0 && selectable.every((u) => sel.has(u.k));
  const toggle = (k: string, on: boolean) => setSel((s) => { const n = new Set(s); on ? n.add(k) : n.delete(k); return n; });
  const reset = () => { setFrom(""); setTo(""); setPaid(""); setMgr(""); setProds(new Set()); setQ(""); setState(""); };
  const filtered = !!(from || to || paid || mgr || prods.size || q || state);
  const productCounts = count(inMonth, (u) => u.p);

  const openPreview = () => {
    const board = toBoardRows(picked, groupOf);
    if (!board.length) return;
    if (board.length > MAX_ROWS) return setPv({ rows: [], next: null, similar: [], note: `한 번에 ${MAX_ROWS}줄까지 신청할 수 있습니다. 지금 ${board.length}줄이니 선택을 줄여 주세요.`, done: null, written: [] });
    setPv({ rows: board, next: null, similar: [], note: "", done: null, written: [] });
    start(async () => {
      const res = await previewRequest(board.map((r) => ({ payee: r.payee, month: r.date.slice(0, 7) })));
      setPv((p) => (p ? ("error" in res ? { ...p, note: res.error } : { ...p, next: res.next, similar: res.similar }) : p));
    });
  };
  const edit = (i: number, f: keyof BoardRow, v: string) => setPv((p) => (p ? { ...p, rows: p.rows.map((r, j) => (j === i ? { ...r, [f]: f === "amount" ? Number(v) : v } : r)) } : p));
  const editAll = (f: "item" | "channel" | "currency", v: string) => v && setPv((p) => (p ? { ...p, rows: p.rows.map((r) => ({ ...r, [f]: v })) } : p));
  const mapProduct = (product: string, group: string) => {
    const next = { ...groupMap, [product]: group };
    setGroupMap(next);
    try {
      localStorage.setItem(MAP_KEY, JSON.stringify(next));
    } catch {}
    setPv((p) => (p ? { ...p, rows: p.rows.map((r) => (r.product === product ? { ...r, group } : r)) } : p));
  };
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
  const pvProducts = pv ? [...new Set(pv.rows.map((r) => r.product))] : [];
  const channelOptions = CHANNEL_GROUPS.map((g) => (
    <optgroup key={g.label} label={g.label}>
      {g.names.map((n) => <option key={n}>{n}</option>)}
    </optgroup>
  ));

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
            <select value={mon} onChange={(e) => { setMon(e.target.value); setFrom(""); setTo(""); setMgr(""); setProds(new Set()); }}>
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
          <div className="field">
            <span>제품 (여러 개 선택)</span>
            <details className="af-multi">
              <summary>{prods.size ? (prods.size === 1 ? [...prods][0] : `${prods.size}개 선택`) : "전체"}</summary>
              <div className="af-multi-list">
                {prods.size > 0 && <button type="button" className="af-link small" onClick={() => setProds(new Set())}>선택 지우기</button>}
                {productCounts.map(([v, n]) => (
                  <label key={v}>
                    <input type="checkbox" className="af-chk" checked={prods.has(v)} onChange={(e) => setProds((s) => { const x = new Set(s); e.target.checked ? x.add(v) : x.delete(v); return x; })} />
                    <span>{v}</span>
                    <small>{n}</small>
                  </label>
                ))}
              </div>
            </details>
          </div>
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
              <option value="missing">신청됨인데 관리보드에 없음</option>
            </select>
          </label>
        </div>
        <div className="row small muted">
          <span>{loadedAt} 시트 기준</span>
          <button type="button" className="btn btn-sm" onClick={() => router.refresh()}>시트 새로 불러오기</button>
          {filtered && <button type="button" className="btn btn-sm btn-ghost" onClick={reset}>필터 지우기</button>}
          <span>체크 칸을 누른 채 아래로 끌면 여러 줄이 한 번에 선택됩니다. 신청됨 건도 체크해서 한 번에 취소할 수 있습니다.</span>
        </div>
      </div>

      {notice && (
        <div className="alert alert-warn">
          {notice}{" "}
          <button type="button" className="af-link" onClick={() => setNotice("")}>닫기</button>
        </div>
      )}
      <div className="table-wrap">
        <table className="table af-table">
          <thead>
            <tr>
              <th><input type="checkbox" className="af-chk" aria-label="이 화면 전체 선택" checked={allOn} onChange={(e) => setSel((s) => { const n = new Set(s); selectable.forEach((u) => (e.target.checked ? n.add(u.k) : n.delete(u.k))); return n; })} /></th>
              {COLS.map(([c, label]) => (
                <th key={c} className={c === "c" ? "right" : undefined} aria-sort={sort.col === c ? (sort.desc ? "descending" : "ascending") : "none"}>
                  <button type="button" className={`af-sort${sort.col === c ? " on" : ""}`} onClick={() => setSort((s) => ({ col: c, desc: s.col === c ? !s.desc : c === "c" }))} title={sort.col === c ? (sort.desc ? "내림차순 정렬 중 · 누르면 오름차순" : "오름차순 정렬 중 · 누르면 내림차순") : "누르면 정렬"}>
                    {label}
                    <span aria-hidden="true">{sort.col === c ? (sort.desc ? "▼" : "▲") : "↕"}</span>
                  </button>
                </th>
              ))}
              <th>
                관리보드 확인{" "}
                <button type="button" className="af-link small" disabled={checking} onClick={() => checkBoard(true)} title="신청됨 건이 관리보드에 실제로 적혀 있는지 다시 확인합니다">{checking ? "확인 중…" : "다시 확인"}</button>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 1500).map((u) => {
              const ok = can(u) || !!requested[u.k];
              const on = sel.has(u.k);
              return (
                <tr key={u.k} className={on ? "af-on" : undefined} onMouseEnter={() => { if (drag.current !== null && ok) toggle(u.k, drag.current); }}>
                  <td
                    className={ok ? "af-pick" : undefined}
                    onMouseDown={(e) => { if (!ok || e.button !== 0) return; e.preventDefault(); skip.current = true; drag.current = !on; toggle(u.k, !on); }}
                  >
                    {ok && (
                      <span className="nowrap">
                        <input type="checkbox" className="af-chk" aria-label={`${u.h} 선택`} checked={on} onChange={(e) => { if (skip.current) return; toggle(u.k, e.target.checked); }} />
                        {requested[u.k] && <>{" "}<span className="pill pill-ok" title={`${requested[u.k].by} · 관리보드 ${requested[u.k].row}행`}>신청됨</span></>}
                      </span>
                    )}
                  </td>
                  <td className="nowrap">{`${Number(u.d.slice(5, 7))}/${Number(u.d.slice(8))}`}</td>
                  <td>{u.l ? <a className="strong" href={u.l} target="_blank" rel="noopener noreferrer">@{u.h}</a> : <span className="strong">@{u.h} <span className="muted small">링크 없음</span></span>}</td>
                  <td>{u.p}</td>
                  <td className="nowrap">{u.m}</td>
                  <td><span className={`pill ${u.paid ? "pill-warn" : "pill-neutral"}`}>{u.paid ? "유가" : "무가"}</span></td>
                  <td>{u.r}</td>
                  <td className="right nowrap">{usd(u.c)}</td>
                  <td className="nowrap small">
                    {requested[u.k] &&
                      (() => {
                        const st = boardState(u);
                        const f = onBoard[pairOf(u)];
                        if (st === "wait") return <span className="muted">확인 중…</span>;
                        if (st === "err") return <span className="muted">확인 못 함</span>;
                        if (st === "none") return <span className="pill pill-warn" title={`신청 때는 ${requested[u.k].row}행에 넣었지만, 지금 관리보드에는 이 달에 이 핸들이 적힌 줄이 없습니다.`}>관리보드에 없음</span>;
                        const list = f as Similar[];
                        const hit = list.find((x) => x.row === requested[u.k].row) || list[0];
                        return (
                          <span className="pill pill-ok" title={list.map((x) => `${x.row}행 · ${x.date} · ${x.name} · ${x.amount} · ${x.note}`).join("\n")}>
                            ✓ {hit.row}행 · {hit.amount}
                          </span>
                        );
                      })()}
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr><td colSpan={9} className="muted">{uploads.length ? "조건에 맞는 건이 없습니다." : "불러온 내용이 없습니다."}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {rows.length > 1500 && <p className="hint">처음 1,500건만 표시했습니다. 필터를 좁혀 주세요.</p>}

      {pv && (
        <div className="card af-pv" ref={pvBox}>
          <div className="af-pv-head">
            <h2>{pv.done ? `관리보드 ${pv.done}행부터 ${pv.rows.length}줄 입력했습니다` : `관리보드에 넣을 줄 ${pv.rows.length}개 · 합계 ${usd(pv.rows.reduce((a, r) => a + (r.amount || 0), 0))}`}</h2>
            <button type="button" className="btn" disabled={busy && !!pv.next && !pv.done} onClick={() => setPv(null)}>{pv.done ? "닫기" : "✕ 취소 (입력 안 함)"}</button>
          </div>
          {!pv.done && pv.rows.length > 0 && (
            <>
              <p className="muted small">「북미유럽」 탭 {pv.next ? `${pv.next}행부터` : "빈 행을 찾는 중…"} 입력합니다. 분류코드·구분·채널코드·환율·원화금액·주차는 시트 수식이 채웁니다. 칸을 고칠 수 있습니다.</p>
              <div className="af-bulk">
                <div className="af-bulk-box">
                  <b>제품별 제품군 (카테고리)</b>
                  {pvProducts.map((p) => (
                    <label key={p}>
                      <span>{p}</span>
                      <select value={pv.rows.find((r) => r.product === p)?.group} onChange={(e) => mapProduct(p, e.target.value)}>{GROUPS.map((g) => <option key={g}>{g}</option>)}</select>
                    </label>
                  ))}
                  <small className="muted">여기서 고르면 그 제품의 모든 줄에 적용되고, 다음에도 기억합니다.</small>
                </div>
                <div className="af-bulk-box">
                  <b>모든 줄에 한 번에 적용</b>
                  <label><span>마케팅비 항목명</span><select value="" onChange={(e) => editAll("item", e.target.value)}><option value="">선택…</option>{ITEMS.map((x) => <option key={x.code} value={x.name}>{`${x.name} (${x.code} · ${x.kind})`}</option>)}</select></label>
                  <label><span>채널명</span><select value="" onChange={(e) => editAll("channel", e.target.value)}><option value="">선택…</option>{channelOptions}</select></label>
                  <label><span>통화</span><select value="" onChange={(e) => editAll("currency", e.target.value)}><option value="">선택…</option>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
                </div>
              </div>
            </>
          )}
          {pv.rows.length > 0 && (
            <div className="af-scroll">
              <table className="table">
                <thead>
                  <tr><th>이름</th><th>집행일</th><th>항목명</th><th>채널명</th><th>거래처명</th><th>통화</th><th>금액</th><th>비고</th><th>제품군</th><th></th></tr>
                </thead>
                <tbody>
                  {pv.rows.map((r, i) => {
                    const sim = pv.similar[i] || [];
                    const w = pv.written[i];
                    const off = !!pv.done;
                    return (
                      <tr key={r.keys[0]}>
                        <td><input aria-label="이름" disabled={off} value={r.name} onChange={(e) => edit(i, "name", e.target.value)} className="w-s" /></td>
                        <td><input aria-label="집행일" disabled={off} type="date" value={r.date} onChange={(e) => edit(i, "date", e.target.value)} /></td>
                        <td><select aria-label="마케팅비 항목명" disabled={off} value={r.item} title={itemLabel(r.item)} onChange={(e) => edit(i, "item", e.target.value)} className="w-m">{ITEMS.map((x) => <option key={x.code} value={x.name}>{x.name}</option>)}</select><div className="muted af-code">{itemLabel(r.item)}</div></td>
                        <td><select aria-label="채널명" disabled={off} value={r.channel} onChange={(e) => edit(i, "channel", e.target.value)} className="w-m">{channelOptions}</select></td>
                        <td><input aria-label="거래처명" disabled={off} value={r.payee} onChange={(e) => edit(i, "payee", e.target.value)} className="w-m" /></td>
                        <td><select aria-label="통화" disabled={off} value={r.currency} onChange={(e) => edit(i, "currency", e.target.value)}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></td>
                        <td><input aria-label="금액" disabled={off} type="number" step="0.01" value={Number.isFinite(r.amount) ? r.amount : ""} onChange={(e) => edit(i, "amount", e.target.value)} className="w-s" /></td>
                        <td><input aria-label="비고" disabled={off} value={r.note} onChange={(e) => edit(i, "note", e.target.value)} className="w-l" /></td>
                        <td><select aria-label="제품군" disabled={off} value={r.group} onChange={(e) => edit(i, "group", e.target.value)} className="w-m">{GROUPS.map((c) => <option key={c}>{c}</option>)}</select></td>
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

      {(picked.length > 0 || pickedDone.length > 0) && !pv && (
        <div className="af-bar">
          <span>
            {[picked.length > 0 && `신청 전 ${picked.length}건 · ${usd(picked.reduce((a, u) => a + (u.c || 0), 0))}`, pickedDone.length > 0 && `신청됨 ${pickedDone.length}건`].filter(Boolean).join(" / ")} 선택
          </span>
          <span className="row">
            <button type="button" className="af-clear" onClick={() => setSel(new Set())}>선택 해제</button>
            {pickedDone.length > 0 && <button type="button" className="btn" onClick={cancelPicked}>신청 취소 ({pickedDone.length}건)</button>}
            {picked.length > 0 && <button type="button" className="btn af-go" onClick={openPreview}>마케팅비 신청 ({picked.length}건)</button>}
          </span>
        </div>
      )}

    </div>
  );
}
