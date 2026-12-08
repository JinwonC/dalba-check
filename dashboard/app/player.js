"use client";
import { useEffect, useState } from "react";
import { tiktokUrl } from "../lib/client";

// TikTok 영상 플레이어. 퍼가기(임베드)가 막힌 영상은 미리 확인해서 안내 + TikTok에서 열기
export function TikTokPlayer({ id, user }) {
  const [ok, setOk] = useState(null);
  const [alt, setAlt] = useState(false);
  useEffect(() => {
    setOk(null); setAlt(false);
    let live = true;
    fetch(`/api/embed?id=${id}&u=${encodeURIComponent(user || "")}`).then((r) => r.json())
      .then((d) => live && setOk(d.ok !== false)).catch(() => live && setOk(true));
    return () => { live = false; };
  }, [id, user]);
  const link = tiktokUrl(user, id);
  if (ok === null) return <div className="player"><div className="player-msg muted">불러오는 중…</div></div>;
  if (ok === false) return (
    <div className="player">
      <div className="player-msg">
        <b>여기서는 재생할 수 없는 영상입니다</b>
        <span className="muted small">크리에이터가 퍼가기를 막았거나 비공개·삭제된 영상입니다.</span>
        <a className="btn" href={link} target="_blank" rel="noreferrer">TikTok에서 열기 ↗</a>
        <button className="ghost small" onClick={() => setOk(true)}>그래도 재생 시도</button>
      </div>
    </div>
  );
  const src = alt ? `https://www.tiktok.com/embed/v2/${id}` : `https://www.tiktok.com/player/v1/${id}?description=1&music_info=0&rel=0`;
  return (
    <div className="player-wrap">
      <div className="player">
        <iframe key={src} src={src} allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowFullScreen title={id} />
      </div>
      <div className="player-alt small">
        재생이 안 되면 <button className="linkbtn" onClick={() => setAlt(!alt)}>다른 플레이어로</button> ·{" "}
        <a href={link} target="_blank" rel="noreferrer">TikTok에서 열기 ↗</a>
      </div>
    </div>
  );
}
