"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { upload } from "@vercel/blob/client";
import type { Draft, DraftFile, DraftNote, Video, VideoGroup, VideoThread } from "@/lib/deals";
import AnnotatedVideo from "@/components/AnnotatedVideo";
import { MAX_DRAFT_BYTES, medDate } from "@/lib/template";
import { useLang, useT } from "@/components/Lang";
import { fmtDate } from "@/lib/i18n";

// Each contracted video is one card ("Video 1", "Video 2", …). The card holds
// every version of that video, so feedback and the re-upload that answers it
// are always in the same place.

type Result = { error: string } | { ok: true } | undefined;

/** What each side can do. The creator page passes the first four, the manager page the last three. */
export type VideoActions = {
  submitDraft?: (item: number, url: string, note: string, file?: DraftFile, revises?: string) => Promise<Result>;
  withdrawDraft?: (draftId: string) => Promise<Result>;
  publish?: (draftId: string, url: string, spark: string) => Promise<Result>;
  review?: (draftId: string, approve: boolean, feedback: string, notes?: Omit<DraftNote, "id">[]) => Promise<Result>;
  addVideo?: (item: number, url: string, spark: string) => Promise<Result>;
  removeVideo?: (videoId: string) => Promise<Result>;
};

/** Where files go and where they play from. `upload` is only given on the creator page. */
export type VideoFiles = { playBase: string; upload?: { url: string; prefix: string } };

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

/** "Nov 30, 2026" for creators, "2026.11.30" in the Korean manager view. */
function useDay() {
  const lang = useLang();
  return (iso?: string) => (lang === "ko" ? fmtDate("ko", iso) : medDate(iso));
}
const mb = (n: number) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;

function Link({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {url}
    </a>
  );
}

/** The draft itself: the uploaded video with its timed notes, or the link. */
function DraftMedia({ d, files, notes, onAdd, onRemove, earlier }: { d: Draft; files: VideoFiles; notes: DraftNote[]; onAdd?: (n: Omit<DraftNote, "id">) => void; onRemove?: (id: string) => void; earlier?: DraftNote[] }) {
  const t = useT();
  if (d.file) {
    return (
      <div className="vplayer">
        <AnnotatedVideo src={`${files.playBase}/${d.id}`} notes={notes} onAdd={onAdd} onRemove={onRemove} earlier={earlier} />
        <span className="muted small">
          {d.file.name} · {mb(d.file.size)} ·{" "}
          <a href={`${files.playBase}/${d.id}`} download={d.file.name}>
            {t("Download")}
          </a>
        </span>
      </div>
    );
  }
  if (d.url) {
    return (
      <div className="vcard-line">
        <span className="vlabel">{t("Draft video")}</span> <Link url={d.url} />
      </div>
    );
  }
  // The file is gone, but the feedback that was given on it stays readable.
  return (
    <>
      <p className="small muted">{t("The uploaded draft file was removed after review.")}</p>
      {notes.length > 0 && (
        <ol className="av-notes">
          {[...notes].sort((a, b) => a.t - b.t).map((n) => (
            <li key={n.id}>
              <span className="av-note">
                <b>{`${Math.floor(n.t / 60)}:${String(Math.floor(n.t % 60)).padStart(2, "0")}`}</b>
                <span>{n.text}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function Feedback({ d, creator }: { d: Draft; creator: boolean }) {
  const t = useT();
  if (!d.feedback) return null;
  return (
    <p className="vfeedback">
      <strong>{creator ? t("Feedback from d'Alba") : t("Feedback sent")}</strong>
      <span className="pre">{d.feedback}</span>
    </p>
  );
}

/** Upload a video file (or paste a link) as a draft. With `revises`, it becomes the next version of that video. */
function DraftForm({ item, revises, title, button, a, files }: { item: number; revises?: string; title: string; button: string; a: VideoActions; files: VideoFiles }) {
  const t = useT();
  const { run, error, pending } = useRun();
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [pickKey, setPickKey] = useState(0);
  const uploading = useRef(false);
  // A small preview of the chosen video, so the creator can see it is the right one.
  const [preview, setPreview] = useState<string | null>(null);
  const choose = (f: File | null) => {
    if (preview) URL.revokeObjectURL(preview);
    setPreview(f && f.type.startsWith("video/") ? URL.createObjectURL(f) : null);
    setFile(f);
  };
  const [progress, setProgress] = useState<number | null>(null);
  const [upError, setUpError] = useState<string | null>(null);
  const [byLink, setByLink] = useState(!files.upload);

  // Upload the chosen video from the browser, then record it as a draft.
  const sendFile = async () => {
    if (!file || !files.upload || !a.submitDraft) return;
    setUpError(null);
    if (!file.type.startsWith("video/")) return setUpError(t("Choose a video file."));
    if (file.size > MAX_DRAFT_BYTES) return setUpError(t("This video is larger than {n}. Send a link instead, or export a smaller file.", { n: mb(MAX_DRAFT_BYTES) }));
    setProgress(0);
    uploading.current = true;
    try {
      const safe = file.name.replace(/[^\w.-]+/g, "_").slice(-80) || "video.mp4";
      const blob = await upload(`${files.upload.prefix}${safe}`, file, {
        access: "private",
        handleUploadUrl: files.upload.url,
        contentType: file.type,
        multipart: file.size > 20 * 1024 * 1024,
        // A progress event can arrive after the upload has finished; ignore it then, or the bar would never clear.
        onUploadProgress: (e) => uploading.current && setProgress(Math.round(e.percentage)),
      });
      const sent = { key: blob.pathname, name: file.name, size: file.size, type: file.type };
      // The upload is done; recording the draft runs as a normal form action so the button always comes back.
      uploading.current = false;
      setProgress(null);
      run(
        () => a.submitDraft!(item, "", note, sent, revises),
        () => {
          choose(null);
          setNote("");
          // A fresh file input, so the name of the video just sent is not left showing.
          setPickKey((k) => k + 1);
        },
      );
    } catch (e) {
      setUpError(t("The upload failed. Check your connection and try again.") + (e instanceof Error && e.message ? ` (${e.message})` : ""));
    } finally {
      uploading.current = false;
      setProgress(null);
    }
  };

  return (
    <form
      className={revises ? "vform vnew vrevise" : "vform vnew"}
      onSubmit={(e) => {
        e.preventDefault();
        if (!byLink) return void sendFile();
        run(
          () => a.submitDraft!(item, url, note, undefined, revises),
          () => {
            setUrl("");
            setNote("");
          },
        );
      }}
    >
      <strong className="small">{title}</strong>
      {byLink ? (
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t("Link to your draft (Google Drive, Dropbox, …)")} required inputMode="url" autoComplete="off" aria-label={t("Link to your draft (Google Drive, Dropbox, …)")} />
      ) : (
        <div className="vpick">
          {preview && <video className="vthumb" src={preview} muted playsInline preload="metadata" />}
          <label className={file ? "btn" : "btn btn-pick"}>
            {/* On a phone this opens the photo library; no capture attribute, so it is not limited to the camera. */}
            <input key={pickKey} type="file" accept="video/*" onChange={(e) => choose(e.target.files?.[0] ?? null)} disabled={progress !== null} hidden />
            {file ? t("Choose a different video") : t("Choose video")}
          </label>
          {file && (
            <span className="small muted">
              {file.name} · {mb(file.size)}
            </span>
          )}
        </div>
      )}
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={revises ? t("What did you change? (optional)") : t("Note for d'Alba (optional)")} autoComplete="off" aria-label={t("Note for d'Alba (optional)")} maxLength={500} />
      {progress !== null && (
        <div className="vprogress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${progress}%` }} />
          <em>{t("Uploading… {n}%. Keep this page open.", { n: progress })}</em>
        </div>
      )}
      <button className="btn btn-primary" disabled={pending || progress !== null || (!byLink && !file)}>
        {pending || progress !== null ? t("Sending…") : button}
      </button>
      {(upError || error) && <p className="alert alert-warn">{upError || error}</p>}
      <small className="muted">
        {byLink ? t("Make sure anyone with the link can view it.") : t("Up to {n}. Use Wi-Fi for large videos.", { n: mb(MAX_DRAFT_BYTES) })} {t("Do not post the video until the draft is approved.")}{" "}
        {files.upload && (
          <button type="button" className="linkish" onClick={() => setByLink(!byLink)} disabled={progress !== null}>
            {byLink ? t("Upload a video file instead") : t("Send a link instead")}
          </button>
        )}
      </small>
    </form>
  );
}

const STEPS = ["Draft sent", "Review", "Approved", "Posted"] as const;
/** How far along the four steps a video is. */
const stepOf = (state: VideoThread["state"]) => ({ changes: 1, pending: 1, approved: 2, posted: 4 })[state];

/** One contracted video: where it stands, what happens next, its current version, and its earlier versions. */
function ThreadCard({ th, item, creator, a, files }: { th: VideoThread; item: number; creator: boolean; a: VideoActions; files: VideoFiles }) {
  const t = useT();
  const day = useDay();
  const { run, error, pending } = useRun();
  const [url, setUrl] = useState("");
  const [spark, setSpark] = useState("");
  const [feedback, setFeedback] = useState("");
  const [rejecting, setRejecting] = useState(false);
  // Timed notes the manager is collecting before sending this version back.
  const [notes, setNotes] = useState<DraftNote[]>([]);
  const d = th.latest;
  const { state, video } = th;
  const version = th.versions.length;
  const earlier = th.versions.slice(0, -1).reverse();
  const reviewing = !creator && !!a.review && (state === "pending" || state === "approved");
  const name = t("Video {n}", { n: th.n });

  const badge = { posted: ["pill pill-ok", t("Posted")], approved: ["pill pill-ok", t("Approved")], pending: ["pill pill-wait", t("In review")], changes: ["pill pill-warn", t("Changes requested")] }[state];
  // One line that says whose turn it is and what to do.
  const next = creator
    ? {
        changes: t("Your turn: make the changes below, then upload the new version of {name} right here.", { name }),
        pending: version > 1 ? t("Version {n} is with d'Alba for review. Nothing to do right now.", { n: version }) : t("With d'Alba for review. Nothing to do right now."),
        approved: t("Approved. Post this video, then enter its link and Spark code below."),
        posted: t("Done. This video is posted."),
      }[state]
    : {
        changes: t("Feedback sent. Waiting for the creator to upload a new version."),
        pending: version > 1 ? t("Your turn: the creator sent version {n}. Check it against your earlier feedback, then approve or ask for changes.", { n: version }) : t("Your turn: watch the draft, then approve or ask for changes."),
        approved: t("Approved. Waiting for the creator to post it and send the link and Spark code."),
        posted: t("Done. This video is posted."),
      }[state];
  const mine = creator ? state === "changes" || state === "approved" : state === "pending";

  const rejectBox = (
    <>
      <textarea
        rows={notes.length ? 2 : 3}
        value={feedback}
        onChange={(e) => setFeedback(e.target.value)}
        placeholder={notes.length ? t("Overall comment (optional). The creator sees this with the {n} timed note(s).", { n: notes.length }) : t("What should the creator change? They see this on their page.")}
        aria-label={t("Feedback")}
      />
      <div className="row">
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending}
          onClick={() =>
            run(
              () => a.review!(d.id, false, feedback, notes),
              () => {
                setRejecting(false);
                setNotes([]);
                setFeedback("");
              },
            )
          }
        >
          {notes.length ? t("Send back with {n} note(s)", { n: notes.length }) : t("Send feedback")}
        </button>
        {state === "pending" && notes.length > 0 && (
          <button type="button" className="btn" disabled={pending} onClick={() => window.confirm(t("Approve and discard the notes you added?")) && run(() => a.review!(d.id, true, ""), () => setNotes([]))}>
            {t("Approve draft")}
          </button>
        )}
        {notes.length === 0 && (
          <button type="button" className="btn btn-ghost" onClick={() => setRejecting(false)}>
            {t("Cancel")}
          </button>
        )}
      </div>
    </>
  );

  return (
    <li className={`vcard vcard-${state}${mine ? " vcard-mine" : ""}`}>
      <div className="vcard-head">
        <strong className="vname">{name}</strong>
        <span className={badge[0]}>{badge[1]}</span>
        {version > 1 && <span className="vver">{t("Version {n}", { n: version })}</span>}
        <span className="vstepname">{t(STEPS[Math.min(stepOf(state), STEPS.length - 1)])}</span>
      </div>
      <div className="vtrack" aria-hidden>
        {STEPS.map((s, i) => (
          <span key={s} className={i < stepOf(state) ? "done" : i === stepOf(state) ? "now" : ""} />
        ))}
      </div>
      <p className={mine ? "vnext mine" : "vnext"}>{next}</p>

      <div className="vversion">
        <DraftMedia
          d={d}
          files={files}
          notes={reviewing ? notes : (d.notes ?? [])}
          onAdd={reviewing ? (n) => setNotes((all) => [...all, { ...n, id: `new-${all.length}-${n.t}` }]) : undefined}
          onRemove={reviewing ? (id) => setNotes((all) => all.filter((n) => n.id !== id)) : undefined}
          earlier={!creator && state === "pending" && earlier[0] ? (earlier[0].notes ?? []) : undefined}
        />
        {!creator && state === "pending" && earlier[0]?.feedback && (
          <p className="vfeedback">
            <strong>{t("Overall comment on the previous version")}</strong>
            <span className="pre">{earlier[0].feedback}</span>
          </p>
        )}
        {d.note && (
          <p className="small pre">
            <span className="vlabel">{creator ? t("Your note") : t("Creator's note")}</span> {d.note}
          </p>
        )}
        {state === "changes" && <Feedback d={d} creator={creator} />}
      </div>

      {video && (
        <div className="vversion">
          <div className="vcard-line">
            <span className="vlabel">{t("Video")}</span> <Link url={video.url} /> <span className="muted small">{day(video.at)}</span>
          </div>
          <div className="vcard-line">
            <span className="vlabel">{t("Spark code")}</span> <code className="spark">{video.spark || "—"}</code>
          </div>
        </div>
      )}

      {/* The creator's reply to feedback goes here, inside the same video. */}
      {creator && state === "changes" && a.submitDraft && (
        <DraftForm item={item} revises={th.id} title={t("Upload version {n} of {name}", { n: version + 1, name })} button={t("Send version {n} for review", { n: version + 1 })} a={a} files={files} />
      )}
      {creator && state === "pending" && a.submitDraft && (
        <details className="vreplace">
          <summary className="small">{t("Have a better cut? Replace this draft")}</summary>
          <DraftForm item={item} revises={th.id} title={t("Replace the draft of {name} that is in review", { name })} button={t("Replace draft")} a={a} files={files} />
        </details>
      )}
      {creator && state === "pending" && a.withdrawDraft && (
        <button type="button" className="linkish small" disabled={pending} onClick={() => window.confirm(t("Take this draft back?")) && run(() => a.withdrawDraft!(d.id))}>
          {version > 1 ? t("Take version {n} back", { n: version }) : t("Take back")}
        </button>
      )}
      {creator && state === "approved" && a.publish && (
        <form
          className="vform"
          onSubmit={(e) => {
            e.preventDefault();
            if (!/tiktok\.com/i.test(url) && !window.confirm(t("This does not look like a TikTok link. Submit it anyway?"))) return;
            run(() => a.publish!(d.id, url, spark));
          }}
        >
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t("Link to the posted video")} required inputMode="url" autoComplete="off" aria-label={t("Link to the posted video")} />
          <input value={spark} onChange={(e) => setSpark(e.target.value)} placeholder={t("Spark code")} required autoComplete="off" aria-label={t("Spark code")} />
          <button className="btn btn-primary" disabled={pending}>
            {pending ? t("Sending…") : t("Submit posted video")}
          </button>
          <small className="muted">
            {t("Spark code: on your posted video tap ··· > Ad settings, turn on Ad authorization, then Generate code. Choose the longest period offered and paste the code here.")}
          </small>
        </form>
      )}

      {!creator && state === "pending" && a.review && (
        <div className="vform">
          {rejecting || notes.length > 0 ? (
            rejectBox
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
      {!creator && state === "approved" && a.review && (
        <div className="vform">
          {rejecting || notes.length > 0 ? (
            rejectBox
          ) : (
            <button type="button" className="linkish small" style={{ justifySelf: "start" }} disabled={pending} onClick={() => setRejecting(true)}>
              {t("Request changes after all")}
            </button>
          )}
        </div>
      )}
      {video && a.removeVideo && (
        <button type="button" className="linkish small" disabled={pending} onClick={() => window.confirm(t("Remove this link?")) && run(() => a.removeVideo!(video.id))}>
          {t("Remove posted link")}
        </button>
      )}
      {error && <p className="alert alert-warn">{error}</p>}
      <span className="vfoot">
        {t("Draft sent {date}", { date: day(d.at) })}
        {d.reviewed_at && ` · ${t("reviewed {date}", { date: day(d.reviewed_at) })}`}
      </span>

      {earlier.length > 0 && (
        // Open while a new version is under review, so the feedback it answers is in view.
        <details className="vhistory">
          <summary>{t("Earlier versions and their feedback ({n})", { n: earlier.length })}</summary>
          {earlier.map((old, i) => (
            <div key={old.id} className="vversion vold">
              <span className="muted small">
                {t("Version {n}", { n: earlier.length - i })} · {t("Draft sent {date}", { date: day(old.at) })}
                {old.reviewed_at && ` · ${t("reviewed {date}", { date: day(old.reviewed_at) })}`} · {old.status === "changes" ? t("Changes requested") : t(old.status === "approved" ? "Approved" : "In review")}
              </span>
              <DraftMedia d={old} files={files} notes={old.notes ?? []} />
              <Feedback d={old} creator={creator} />
            </div>
          ))}
        </details>
      )}
    </li>
  );
}

/** A posted link recorded with no draft (added by a manager, or from before drafts existed). */
function LooseVideo({ v, a }: { v: Video; a: VideoActions }) {
  const t = useT();
  const day = useDay();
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

function Group({ g, creator, a, files }: { g: VideoGroup; creator: boolean; a: VideoActions; files: VideoFiles }) {
  const t = useT();
  const { run, error, pending } = useRun();
  const [url, setUrl] = useState("");
  const [spark, setSpark] = useState("");
  const left = Math.max(0, g.count - g.videos.length);
  const count = (state: VideoThread["state"]) => g.threads.filter((x) => x.state === state).length;
  // The same number the server will give the next video.
  const nextNumber = Math.max(0, ...g.threads.map((x) => x.n)) + 1;

  return (
    <div className="vgroup">
      <div className="vgroup-head">
        <h3>{g.product}</h3>
        <span className="vgroup-count">
          {t("{a} of {b} posted", { a: g.videos.length, b: g.count })}
          {count("changes") > 0 && <span className={creator ? "need" : ""}>{t("{n} need a new version", { n: count("changes") })}</span>}
          {count("pending") > 0 && <span className={creator ? "" : "need"}>{t("{n} in review", { n: count("pending") })}</span>}
          {count("approved") > 0 && <span className={creator ? "need" : ""}>{t("{n} approved, not posted", { n: count("approved") })}</span>}
          {left === 0 && <span className="pill pill-ok">{t("All in")}</span>}
        </span>
      </div>
      <div className="vbar" aria-hidden>
        <span style={{ width: `${g.count ? Math.min(100, (g.videos.length / g.count) * 100) : 0}%` }} />
      </div>
      {g.threads.length + g.loose.length === 0 ? (
        <p className="small muted">{t("No drafts yet.")}</p>
      ) : (
        <ol className="vcards">
          {g.threads.map((th) => (
            <ThreadCard key={th.id} th={th} item={g.item} creator={creator} a={a} files={files} />
          ))}
          {g.loose.map((v) => (
            <LooseVideo key={v.id} v={v} a={a} />
          ))}
        </ol>
      )}

      {/* A brand-new video is started here; replies to feedback go inside that video's card above. */}
      {creator && a.submitDraft && g.open > 0 && (
        <DraftForm
          item={g.item}
          title={g.threads.length ? t("Start Video {n}: upload its first draft", { n: nextNumber }) : t("Upload the first draft of Video {n}", { n: nextNumber })}
          button={t("Send draft for review")}
          a={a}
          files={files}
        />
      )}
      {creator && g.open > 0 && count("changes") > 0 && <p className="small muted vtip">{t("Sending a new version of a video you got feedback on? Use the upload box inside that video above, not this one.")}</p>}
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

/** Per product, one card per contracted video with its versions, feedback and posted link. */
export default function VideoFlow({ groups, role, actions, files }: { groups: VideoGroup[]; role: "creator" | "manager"; actions: VideoActions; files: VideoFiles }) {
  const t = useT();
  const creator = role === "creator";
  const all = groups.flatMap((g) => g.threads);
  const n = (state: VideoThread["state"]) => all.filter((x) => x.state === state).length;
  // What this person has to do now, before the details.
  const todo = creator
    ? [n("changes") > 0 && t("{n} video(s) need a new version after feedback", { n: n("changes") }), n("approved") > 0 && t("{n} approved video(s) to post and send the link for", { n: n("approved") })]
    : [n("pending") > 0 && t("{n} draft(s) to review", { n: n("pending") })];
  const list = todo.filter(Boolean) as string[];
  return (
    <>
      {list.length > 0 && (
        <div className="vtodo">
          <strong>{creator ? t("To do") : t("Your to-do")}</strong>
          <ul>
            {list.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      {groups.map((g) => (
        <Group key={g.item} g={g} creator={creator} a={actions} files={files} />
      ))}
    </>
  );
}
