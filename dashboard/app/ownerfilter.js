"use client";
import { useEffect, useMemo, useState } from "react";

// 담당자(검수자) 필터. 선택은 브라우저에 기억됨
const KEY = "dash_owner_filter";
export function useOwnerFilter(rows, ownerOf) {
  const [owner, setOwnerState] = useState("");
  useEffect(() => { try { setOwnerState(localStorage.getItem(KEY) || ""); } catch {} }, []);
  const setOwner = (v) => { setOwnerState(v); try { localStorage.setItem(KEY, v); } catch {} };
  const names = useMemo(() => {
    const c = new Map();
    for (const r of rows) { const n = ownerOf(r) || ""; c.set(n, (c.get(n) || 0) + 1); }
    return [...c.entries()].sort((a, b) => (a[0] === "") - (b[0] === "") || b[1] - a[1]);
  }, [rows]);
  // 저장된 담당자가 지금 목록에 없으면 전체로
  const active = owner && names.some(([n]) => n === (owner === "_none" ? "" : owner)) ? owner : "";
  const match = (r) => !active || (ownerOf(r) || "") === (active === "_none" ? "" : active);
  return { owner: active, setOwner, names, match };
}

export function OwnerSelect({ f, label = "담당자" }) {
  return (
    <label>{label}
      <select value={f.owner} onChange={(e) => f.setOwner(e.target.value)}>
        <option value="">전체</option>
        {f.names.map(([n, c]) => <option key={n || "_none"} value={n || "_none"}>{n || "미지정"} ({c})</option>)}
      </select>
    </label>
  );
}
