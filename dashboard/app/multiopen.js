"use client";
import { useState } from "react";

// 여러 영상 선택 → 한 창(/watch)에서 한꺼번에 보기. 최대 10개
export const MAX_PICK = 10;

export function usePick() {
  const [picked, setPicked] = useState([]); // [{id, user}]
  const has = (id) => picked.some((p) => p.id === id);
  function toggle(r) {
    setPicked((ps) => {
      if (ps.some((p) => p.id === r.video_id)) return ps.filter((p) => p.id !== r.video_id);
      if (ps.length >= MAX_PICK) { alert(`최대 ${MAX_PICK}개까지 선택할 수 있습니다 / Max ${MAX_PICK} videos`); return ps; }
      return [...ps, { id: r.video_id, user: r.username || "" }];
    });
  }
  function open() {
    if (!picked.length) return;
    const q = new URLSearchParams({ v: picked.map((p) => p.id).join(","), u: picked.map((p) => p.user).join(",") });
    window.open("/watch?" + q.toString(), "_blank");
  }
  return { picked, has, toggle, clear: () => setPicked([]), open };
}

export function PickBox({ r, pick }) {
  const on = pick.has(r.video_id);
  return (
    <td className="pick">
      <input type="checkbox" checked={on} title="여러 개 선택해서 한 번에 보기"
        disabled={!on && pick.picked.length >= MAX_PICK} onChange={() => pick.toggle(r)} />
    </td>
  );
}

export function PickBar({ pick }) {
  if (!pick.picked.length) return null;
  return (
    <div className="pickbar">
      <span><b>{pick.picked.length}</b> / {MAX_PICK}개 선택</span>
      <button onClick={pick.open}>▶ 선택한 영상 한 번에 보기</button>
      <button className="ghost" onClick={pick.clear}>선택 해제</button>
    </div>
  );
}
