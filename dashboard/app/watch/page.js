"use client";
import { useEffect, useState } from "react";
import { TikTokPlayer } from "../player";

// /watch?v=id1,id2&u=user1,user2 : 선택한 영상(최대 10개)을 한 화면에 TikTok 플레이어로 보여줌
export default function Watch() {
  const [items, setItems] = useState(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const ids = (q.get("v") || "").split(",").filter((s) => /^\d+$/.test(s)).slice(0, 10);
    const users = (q.get("u") || "").split(",");
    setItems(ids.map((id, i) => ({ id, user: users[i] || "" })));
  }, []);
  if (!items) return null;
  return (
    <main className="wrap">
      <header className="top">
        <div>
          <h1>영상 모아보기 <span className="muted">{items.length}개</span></h1>
          <p className="muted">퍼가기가 막힌 영상은 "TikTok에서 열기"로 보세요.</p>
        </div>
      </header>
      {!items.length ? <div className="card empty">선택한 영상이 없습니다</div> : (
        <div className="watch-grid">
          {items.map((it) => (
            <div key={it.id} className="watch-item card">
              <TikTokPlayer id={it.id} user={it.user} />
              <div className="watch-meta small">{it.user ? "@" + it.user : it.id}</div>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
