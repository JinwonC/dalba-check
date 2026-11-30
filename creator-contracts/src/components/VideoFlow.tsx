"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Draft, Video, VideoGroup } from "@/lib/deals";

// Kept here, not imported from lib/deals, because that file is server-only.
const readyDrafts = (g: VideoGroup) => g.drafts.filter((d) => d.status === "approved" && !g.videos.some((v) => v.draft === d.id));
import { useT } from "@/components/Lang";

type Result = { error: string } | { ok: true } | undefined;

/** What each side can do. The creator page passes the first four, the manager page the last four. */
export type VideoActions = {
  submitDraft?: (item: number, url: string, note: string) => Promise<Result>;
  withdrawDraft?: (draftId: string) => Promise<Result>;
  publish?: (draftId: string, url: string, spark: string) => Promise<Result>;
  review?: (draftId: string, approve: boolean, feedback: string) => Promise<Result>;
  addVideo?: (item: number, url: string, spark: string) => Promise<Result>;
  removeVideo?: (videoId: string) => Promise<Result>;
};

function useRun() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<Result>, after?: () => void) => {
    setError(null);
    start(async () => {
      const res = await fn();
      if (res && "error" in res) return setError(res.error);
      after?.();
      router.refresh();
    });
  };
  return { run, error, pending };
}

const day = (iso?: string) => (iso || "").slice(0, 10);

function Link({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {url}
    </a>
  );
}

function DraftCard({ d, video, creator, a }: { d: Draft; video?: Video; creator: boolean; a: VideoActions }) {
  const t = useT();
  const { run, error, pending } = useRun();
  const [url, setUrl] = useState("");
  const [spark, setSpark] = useState("");
  const [feedback, setFeedback] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const state = video ? "posted" : d.status;
  const badge = { posted: ["pill pill-ok", t("Posted")], approved: ["pill pill-ok", t("Approved")], pending: ["pill pill-wait", t("In review")], changes: ["pill pill-warn", t("Changes requested")] }[state];

  return (
    <li className={`vcard vcard-${state}`}>
      <div className="vcard-head">
        <span className={badge[0]}>{badge[1]}</span>
        <span className="muted small">
          {t("Draft sent {date}", { date: day(d.at) })}
          {d.reviewed_at && ` · ${t("reviewed {date}", { date: day(d.reviewed_at) })}`}
        </span>
      </div>
      <div className="vcard-line">
        <span className="vlabel">{t("Draft video")}</span> <Link url={d.url} />
      </div>
      {d.note && <p className="small pre">{d.note}</p>}
      {state === "changes" && d.feedback && (
        <p className="vfeedback">
          <strong>{creator ? t("Feedback from d'Alba") : t("Feedback sent")}</strong>
          <span className="pre">{d.feedback}</span>
        </p>
      )}
      {video && (
        <>
          <div className="vcard-line">
            <span className="vlabel">{t("Video")}</span> <Link url={video.url} /> <span className="muted small">{day(video.at)}</span>
          </div>
          <div className="vcard-line">
            <span className="vlabel">{t("Spark code")}</span> <code className="spark">{video.spark || "—"}</code>
          </div>
        </>
      )}

      {creator && state === "pending" && a.withdrawDraft && (
        <button type="button" className="linkish small" disabled={pending} onClick={() => window.confirm(t("Take this draft back?")) && run(() => a.withdrawDraft!(d.id))}>
          {t("Take back")}
        </button>
      )}
      {creator && state === "changes" && <p className="small muted">{t("Send a new draft below when the changes are made.")}</p>}
      {creator && state === "approved" && a.publish && (
        <form
          className="vform"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => a.publish!(d.id, url, spark));
          }}
        >
          <p className="small">
            <strong>{t("Approved. Post the video, then send us its link and Spark code.")}</strong>
          </p>
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t("Link to the posted video")} required inputMode="url" autoComplete="off" aria-label={t("Link to the posted video")} />
          <input value={spark} onChange={(e) => setSpark(e.target.value)} placeholder={t("Spark code")} required autoComplete="off" aria-label={t("Spark code")} />
          <button className="btn btn-primary" disabled={pending}>
            {pending ? t("Sending…") : t("Submit posted video")}
          </button>
        </form>
      )}

      {!creator && state === "pending" && a.review && (
        <div className="vform">
          {rejecting ? (
            <>
              <textarea rows={3} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder={t("What should the creator change? They see this on their page.")} aria-label={t("Feedback")} />
              <div className="row">
                <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => a.review!(d.id, false, feedback))}>
                  {t("Send feedback")}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setRejecting(false)}>
                  {t("Cancel")}
                </button>
              </div>
            </>
          ) : (
            <div className="row">
              <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => a.review!(d.id, true, ""))}>
                {t("Approve draft")}
              </button>
              <button type="button" className="btn" disabled={pending} onClick={() => setRejecting(true)}>
                {t("Request changes")}
              </button>
            </div>
          )}
        </div>
      )}
      {!creator && state === "approved" && (
        <p className="small muted">
          {t("Waiting for the creator to post it and send the link and Spark code.")}{" "}
          {a.review && (
            <button type="button" className="linkish" disabled={pending} onClick={() => setRejecting(true)}>
              {t("Request changes after all")}
            </button>
          )}
        </p>
      )}
      {!creator && state === "approved" && rejecting && a.review && (
        <div className="vform">
          <textarea rows={3} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder={t("What should the creator change? They see this on their page.")} aria-label={t("Feedback")} />
          <div className="row">
            <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => a.review!(d.id, false, feedback), () => setRejecting(false))}>
              {t("Send feedback")}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setRejecting(false)}>
              {t("Cancel")}
            </button>
          </div>
        </div>
      )}
      {video && a.removeVideo && (
        <button type="button" className="linkish small" disabled={pending} onClick={() => window.confirm(t("Remove this link?")) && run(() => a.removeVideo!(video.id))}>
          {t("Remove posted link")}
        </button>
      )}
      {error && <p className="alert alert-warn">{error}</p>}
    </li>
  );
}

/** A posted link recorded with no draft (added by a manager, or from before drafts existed). */
function LooseVideo({ v, a }: { v: Video; a: VideoActions }) {
  const t = useT();
  const { run, error, pending } = useRun();
  return (
    <li className="vcard vcard-posted">
      <div className="vcard-head">
        <span className="pill pill-ok">{t("Posted")}</span>
        <span className="muted small">{day(v.at)}</span>
      </div>
      <div className="vcard-line">
        <span className="vlabel">{t("Video")}</span> <Link url={v.url} />
      </div>
      {v.spark && (
        <div className="vcard-line">
          <span className="vlabel">{t("Spark code")}</span> <code className="spark">{v.spark}</code>
        </div>
      )}
      {a.removeVideo && (
        <button type="button" className="linkish small" disabled={pending} onClick={() => window.confirm(t("Remove this link?")) && run(() => a.removeVideo!(v.id))}>
          {t("Remove posted link")}
        </button>
      )}
      {error && <p className="alert alert-warn">{error}</p>}
    </li>
  );
}

function Group({ g, creator, a }: { g: VideoGroup; creator: boolean; a: VideoActions }) {
  const t = useT();
  const { run, error, pending } = useRun();
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [spark, setSpark] = useState("");
  const left = Math.max(0, g.count - g.videos.length);
  const pendingCount = g.drafts.filter((d) => d.status === "pending").length;
  const ready = readyDrafts(g).length;
  const loose = g.videos.filter((v) => !v.draft || !g.drafts.some((d) => d.id === v.draft));

  return (
    <div className="vgroup">
      <div className="vgroup-head">
        <h3>{g.product}</h3>
        <span className="vgroup-count">
          {t("{a} of {b} posted", { a: g.videos.length, b: g.count })}
          {pendingCount > 0 && <span className="need">{t("{n} in review", { n: pendingCount })}</span>}
          {ready > 0 && <span className="need">{t("{n} approved, not posted", { n: ready })}</span>}
          {left === 0 && <span className="pill pill-ok">{t("All in")}</span>}
        </span>
      </div>
      <div className="vbar" aria-hidden>
        <span style={{ width: `${g.count ? Math.min(100, (g.videos.length / g.count) * 100) : 0}%` }} />
      </div>
      {g.drafts.length + loose.length === 0 ? (
        <p className="small muted">{t("No drafts yet.")}</p>
      ) : (
        <ol className="vcards">
          {g.drafts.map((d) => (
            <DraftCard key={d.id} d={d} video={g.videos.find((v) => v.draft === d.id)} creator={creator} a={a} />
          ))}
          {loose.map((v) => (
            <LooseVideo key={v.id} v={v} a={a} />
          ))}
        </ol>
      )}

      {creator && a.submitDraft && g.open > 0 && (
        <form
          className="vform vnew"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => a.submitDraft!(g.item, url, note),
              () => {
                setUrl("");
                setNote("");
              },
            );
          }}
        >
          <strong className="small">{t("Send a draft for review")}</strong>
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t("Link to your draft (Google Drive, Dropbox, …)")} required inputMode="url" autoComplete="off" aria-label={t("Link to your draft (Google Drive, Dropbox, …)")} />
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("Note for d'Alba (optional)")} autoComplete="off" aria-label={t("Note for d'Alba (optional)")} maxLength={500} />
          <button className="btn btn-primary" disabled={pending}>
            {pending ? t("Sending…") : t("Send draft")}
          </button>
          <small className="muted">{t("Make sure anyone with the link can view it. Do not post the video until the draft is approved.")}</small>
        </form>
      )}
      {!creator && a.addVideo && left > 0 && (
        <details className="vdirect">
          <summary className="small">{t("Record a posted video without a draft")}</summary>
          <form
            className="vform"
            onSubmit={(e) => {
              e.preventDefault();
              run(
                () => a.addVideo!(g.item, url, spark),
                () => {
                  setUrl("");
                  setSpark("");
                },
              );
            }}
          >
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t("Link to the posted video")} required inputMode="url" autoComplete="off" aria-label={t("Link to the posted video")} />
            <input value={spark} onChange={(e) => setSpark(e.target.value)} placeholder={t("Spark code (optional)")} autoComplete="off" aria-label={t("Spark code (optional)")} />
            <button className="btn" disabled={pending}>
              {pending ? t("Saving…") : t("Add link")}
            </button>
          </form>
        </details>
      )}
      {error && <p className="alert alert-warn">{error}</p>}
    </div>
  );
}

/** Per product: drafts in review, approved drafts waiting to be posted, and posted videos with their Spark codes. */
export default function VideoFlow({ groups, role, actions }: { groups: VideoGroup[]; role: "creator" | "manager"; actions: VideoActions }) {
  return (
    <>
      {groups.map((g) => (
        <Group key={g.item} g={g} creator={role === "creator"} a={actions} />
      ))}
    </>
  );
}
