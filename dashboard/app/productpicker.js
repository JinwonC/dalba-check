"use client";
import { useEffect, useRef, useState } from "react";

// 제품 선택: 이름·PID로 검색, 긴 이름은 두 줄까지 보여줌
// items: [{ value, name, id, count }]  value=""는 전체
export function ProductPicker({ items, value, onChange, allLabel = "전체 제품", label = "제품(PID)" }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef(null);
  useEffect(() => {
    const h = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  const sel = items.find((i) => i.value === value);
  const qq = q.trim().toLowerCase();
  const list = !qq ? items : items.filter((i) => (i.name || "").toLowerCase().includes(qq) || (i.id || "").includes(qq));
  const pick = (v) => { onChange(v); setOpen(false); setQ(""); };
  return (
    <div className="pp" ref={box}>
      <span className="pp-label">{label}</span>
      <button type="button" className={"pp-btn" + (open ? " open" : "")} onClick={() => setOpen(!open)} title={sel ? sel.name : allLabel}>
        <span className="pp-name">{sel ? sel.name : `${allLabel} (${items.length}개)`}</span>
        {sel?.id && <span className="pp-id mono">{sel.id}</span>}
        <span className="pp-caret">▾</span>
      </button>
      {open && (
        <div className="pp-pop">
          <input autoFocus placeholder="제품 이름 또는 PID 검색" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && list.length) pick(list[0].value); if (e.key === "Escape") setOpen(false); }} />
          <div className="pp-list">
            {!qq && <div className={"pp-item" + (!value ? " on" : "")} onClick={() => pick("")}><span className="pp-name">{allLabel}</span></div>}
            {list.map((i) => (
              <div key={i.value} className={"pp-item" + (i.value === value ? " on" : "")} onClick={() => pick(i.value)}>
                <span className="pp-name">{i.name}</span>
                <span className="pp-meta"><span className="mono">{i.id || "-"}</span>{i.count != null && <span className="badge">{i.count}</span>}</span>
              </div>
            ))}
            {!list.length && <div className="pp-empty muted small">"{q}"에 맞는 제품이 없습니다</div>}
          </div>
        </div>
      )}
    </div>
  );
}
