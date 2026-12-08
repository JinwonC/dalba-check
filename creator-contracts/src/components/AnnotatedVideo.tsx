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
  /** Feedback given on the previous version, shown beside this one so it can be checked point by point. */
  earlier?: DraftNote[];
};

/**
 * A video with feedback pinned to moments in it. Each note has a time, an
 * optional box drawn on the picture and a comment. Picking a note jumps to
 * that moment and pauses there.
 */
export default function AnnotatedVideo({ src, notes, onAdd, onRemove, earlier = [] }: Props) {
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const [now, setNow] = useState(0);
  const [duration, setDuration] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  // While adding a note: the paused moment, the box dragged on the picture, and the comment.
  const [adding, setAdding] = useState<{ t: number; x?: number; y?: number; w?: number; h?: number } | null>(null);
  // Where the current drag started, as fractions of the picture.
  const from = useRef<{ x: number; y: number } | null>(null);
  const [text, setText] = useState("");
  const sorted = [...notes].sort((a, b) => a.t - b.t);
  const stage = useRef<HTMLDivElement>(null);
  const before = [...earlier].sort((a, b) => a.t - b.t).map((n) => ({ ...n, id: `earlier-${n.id}` }));
  // Earlier points the reviewer has ticked off as fixed in this version.
  const [fixed, setFixed] = useState<string[]>([]);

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
    // On a phone the notes sit below the video: bring the paused frame back into view.
    const box = stage.current?.getBoundingClientRect();
    if (box && (box.top < 0 || box.bottom > window.innerHeight)) stage.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const start = () => {
    const v = video.current;
    if (!v) return;
    v.pause();
    setPicked(null);
    setText("");
    setAdding({ t: Math.round(v.currentTime * 10) / 10 });
  };

  const at = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)), y: Math.min(1, Math.max(0, (e.clientY - box.top) / box.height)) };
  };
  // Drag from one corner to the other to draw the box.
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!adding) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    from.current = at(e);
    setAdding({ t: adding.t, x: from.current.x, y: from.current.y, w: 0, h: 0 });
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!adding || !from.current) return;
    const p = at(e);
    setAdding({ t: adding.t, x: Math.min(from.current.x, p.x), y: Math.min(from.current.y, p.y), w: Math.abs(p.x - from.current.x), h: Math.abs(p.y - from.current.y) });
  };
  const up = () => {
    if (!from.current) return;
    from.current = null;
    // A tap or a tiny drag is not a box.
    setAdding((cur) => (cur && (cur.w ?? 0) > 0.03 && (cur.h ?? 0) > 0.03 ? cur : cur && { t: cur.t }));
  };

  const save = () => {
    if (!adding || !text.trim() || !onAdd) return;
    onAdd({ t: adding.t, ...(adding.w ? { x: adding.x, y: adding.y, w: adding.w, h: adding.h } : {}), text: text.trim() });
    setAdding(null);
    setText("");
  };

  // The picked note stays up while paused on it; otherwise show whatever is near the current moment.
  const old = before.find((n) => n.id === picked);
  const shown = adding ? [] : old ? [old] : sorted.filter((n) => (picked ? n.id === picked : Math.abs(n.t - now) <= NEAR));

  return (
    <div className={sorted.length || before.length || onAdd ? "av av-wide" : "av"}>
      <div className="av-main">
      <div className="av-stage" ref={stage}>
        <video ref={video} controls={!adding} playsInline preload="metadata" src={src} />
        <div className={adding ? "av-layer placing" : "av-layer"} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          {shown.map((n) => <Mark key={n.id} n={n} old={n.id === old?.id} />)}
          {adding && <Mark n={adding} />}
          {adding && !adding.w && <span className="av-hint">{t("Drag on the video to draw a box (optional)")}</span>}
        </div>
        {shown.length > 0 && (
          <div className="av-caption">
            {shown.map((n) => (
              <p key={n.id}>
                <b>{clock(n.t)}</b> {n.id === old?.id && <i>{t("Earlier feedback")}: </i>}
                {n.text}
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

      </div>

      <div className="av-side">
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
              {!!adding.w && (
                <button type="button" className="linkish small" onClick={() => setAdding({ t: adding.t })}>
                  {t("Clear the box")}
                </button>
              )}
            </div>
          </div>
        ) : (
          <button type="button" className="btn btn-sm" onClick={start}>
            {t("Add feedback at this moment ({time})", { time: clock(now) })}
          </button>
        ))}

      {before.length > 0 && (
        <div className="av-earlier">
          <strong className="small">{t("Feedback on the previous version: tap one to jump to that moment in this version")}</strong>
          <ol className="av-notes">
            {before.map((n) => (
              <li key={n.id} className={picked === n.id ? "on" : ""}>
                <button type="button" className={fixed.includes(n.id) ? "av-note fixed" : "av-note"} onClick={() => jump(n)}>
                  <b>{clock(n.t)}</b>
                  <span>{n.text}</span>
                </button>
                <label className="av-check">
                  <input type="checkbox" checked={fixed.includes(n.id)} onChange={(e) => setFixed((all) => (e.target.checked ? [...all, n.id] : all.filter((x) => x !== n.id)))} />
                  {t("Fixed")}
                </label>
              </li>
            ))}
          </ol>
        </div>
      )}
      </div>
    </div>
  );
}

/** The box drawn for a note. Notes from before boxes existed have a single spot, shown with an arrow. */
function Mark({ n, old }: { n: Pick<DraftNote, "x" | "y" | "w" | "h">; old?: boolean }) {
  if (n.x === undefined || n.y === undefined) return null;
  if (!n.w || !n.h) return n.w === 0 ? null : <Arrow x={n.x} y={n.y} />;
  return <span className={old ? "av-box old" : "av-box"} style={{ left: `${n.x * 100}%`, top: `${n.y * 100}%`, width: `${n.w * 100}%`, height: `${n.h * 100}%` }} />;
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
