"use client";
import { useEffect, useState } from "react";
import { tiktokUrl } from "../../lib/client";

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
          <p className="muted">재생이 안 되는 영상은 아래 "TikTok에서 열기"를 누르세요.</p>
        </div>
      </header>
      {!items.length ? <div className="card empty">선택한 영상이 없습니다</div> : (
        <div className="watch-grid">
          {items.map((it) => (
            <div key={it.id} className="watch-item card">
              <iframe src={`https://www.tiktok.com/player/v1/${it.id}?description=1&music_info=0&rel=0`}
                allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowFullScreen title={it.id} />
              <div className="watch-meta">
                <span className="small">{it.user ? "@" + it.user : it.id}</span>
                <a className="small" href={tiktokUrl(it.user, it.id)} target="_blank" rel="noreferrer">TikTok에서 열기 ↗</a>
              </div>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
