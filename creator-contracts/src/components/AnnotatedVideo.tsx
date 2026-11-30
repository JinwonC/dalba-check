"use client";

import { useEffect, useRef, useState } from "react";
import type { DraftNote } from "@/lib/deals";
import { useT } from "@/components/Lang";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** How long before and after its moment a note's marker stays on screen while the video plays. */
const NEAR = 1.2;

type Props = {
  src: string;
  notes: DraftNote[];
  /** Given on the manager's side while reviewing: add or remove a note. */
  onAdd?: (note: Omit<DraftNote, "id">) => void;
  onRemove?: (id: string) => void;
};

/**
 * A video with feedback pinned to moments in it. Each note has a time, an
 * optional point on the picture (shown as an arrow) and a comment. Picking a
 * note jumps to that moment and pauses there.
 */
export default function AnnotatedVideo({ src, notes, onAdd, onRemove }: Props) {
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const [now, setNow] = useState(0);
  const [duration, setDuration] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  // While adding a note: the paused moment, the point tapped on the picture, and the comment.
  const [adding, setAdding] = useState<{ t: number; x?: number; y?: number } | null>(null);
  const [text, setText] = useState("");
  const sorted = [...notes].sort((a, b) => a.t - b.t);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const tick = () => setNow(v.currentTime);
    const meta = () => setDuration(Number.isFinite(v.duration) ? v.duration : 0);
    const play = () => setPicked(null);
    v.addEventListener("timeupdate", tick);
    v.addEventListener("seeked", tick);
    v.addEventListener("loadedmetadata", meta);
    v.addEventListener("durationchange", meta);
    v.addEventListener("play", play);
    meta();
    return () => {
      v.removeEventListener("timeupdate", tick);
      v.removeEventListener("seeked", tick);
      v.removeEventListener("loadedmetadata", meta);
      v.removeEventListener("durationchange", meta);
      v.removeEventListener("play", play);
    };
  }, []);

  const jump = (n: DraftNote) => {
    const v = video.current;
    if (!v) return;
    v.pause();
    v.currentTime = n.t;
    setNow(n.t);
    setPicked(n.id);
  };

  const start = () => {
    const v = video.current;
    if (!v) return;
    v.pause();
    setPicked(null);
    setText("");
    setAdding({ t: Math.round(v.currentTime * 10) / 10 });
  };

  const place = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!adding) return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    const y = Math.min(1, Math.max(0, (e.clientY - box.top) / box.height));
    setAdding({ ...adding, x, y });
  };

  const save = () => {
    if (!adding || !text.trim() || !onAdd) return;
    onAdd({ t: adding.t, ...(adding.x !== undefined ? { x: adding.x, y: adding.y } : {}), text: text.trim() });
    setAdding(null);
    setText("");
  };

  // The picked note stays up while paused on it; otherwise show whatever is near the current moment.
  const shown = adding ? [] : sorted.filter((n) => (picked ? n.id === picked : Math.abs(n.t - now) <= NEAR));

  return (
    <div className="av">
      <div className="av-stage">
        <video ref={video} controls={!adding} playsInline preload="metadata" src={src} />
        <div className={adding ? "av-layer placing" : "av-layer"} onClick={place}>
          {shown.map((n) => n.x !== undefined && n.y !== undefined && <Arrow key={n.id} x={n.x} y={n.y} />)}
          {adding && adding.x !== undefined && adding.y !== undefined && <Arrow x={adding.x} y={adding.y} />}
          {adding && adding.x === undefined && <span className="av-hint">{t("Tap the spot you mean (optional)")}</span>}
        </div>
        {shown.length > 0 && (
          <div className="av-caption">
            {shown.map((n) => (
              <p key={n.id}>
                <b>{clock(n.t)}</b> {n.text}
              </p>
            ))}
          </div>
        )}
      </div>

      {duration > 0 && sorted.length > 0 && (
        <div className="av-line" aria-hidden>
          <span className="av-now" style={{ width: `${Math.min(100, (now / duration) * 100)}%` }} />
          {sorted.map((n) => (
            <button key={n.id} type="button" tabIndex={-1} className={picked === n.id ? "av-dot on" : "av-dot"} style={{ left: `${Math.min(100, (n.t / duration) * 100)}%` }} onClick={() => jump(n)} />
          ))}
        </div>
      )}

      {sorted.length > 0 && (
        <ol className="av-notes">
          {sorted.map((n) => (
            <li key={n.id} className={picked === n.id ? "on" : ""}>
              <button type="button" className="av-note" onClick={() => jump(n)}>
                <b>{clock(n.t)}</b>
                <span>{n.text}</span>
              </button>
              {onRemove && (
                <button type="button" className="linkish small" onClick={() => onRemove(n.id)}>
                  {t("Remove")}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}

      {onAdd &&
        (adding ? (
          <div className="av-add">
            <strong className="small">{t("Feedback at {time}", { time: clock(adding.t) })}</strong>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t("e.g. Zoom in on the product here")} aria-label={t("Feedback")} maxLength={500} autoFocus onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), save())} />
            <div className="row">
              <button type="button" className="btn btn-sm btn-primary" disabled={!text.trim()} onClick={save}>
                {t("Add this note")}
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAdding(null)}>
                {t("Cancel")}
              </button>
              {adding.x !== undefined && (
                <button type="button" className="linkish small" onClick={() => setAdding({ t: adding.t })}>
                  {t("Clear the arrow")}
                </button>
              )}
            </div>
          </div>
        ) : (
          <button type="button" className="btn btn-sm" onClick={start}>
            {t("Add feedback at this moment ({time})", { time: clock(now) })}
          </button>
        ))}
    </div>
  );
}

/** An arrow pointing at a spot, with a ring on it. It comes from whichever side has room. */
function Arrow({ x, y }: { x: number; y: number }) {
  const flipX = x < 0.3 ? -1 : 1;
  const flipY = y < 0.3 ? -1 : 1;
  return (
    <svg className="av-arrow" style={{ left: `${x * 100}%`, top: `${y * 100}%`, transform: `scale(${flipX}, ${flipY})` }} width="120" height="120" viewBox="-60 -60 120 120" aria-hidden>
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <g stroke="#141414" strokeWidth="9">
          <circle r="13" />
          <path d="M-52 -52 L-17 -17 M-17 -34 L-17 -17 L-34 -17" />
        </g>
        <g stroke="#f2c029" strokeWidth="5">
          <circle r="13" />
          <path d="M-52 -52 L-17 -17 M-17 -34 L-17 -17 L-34 -17" />
        </g>
      </g>
    </svg>
  );
}
