import Link from "next/link";
import { requireUser } from "@/lib/session";
import CopyLink from "@/components/CopyLink";
import Stepper from "@/components/Stepper";
import { DeleteSelected, SelectAll } from "@/components/BulkDelete";
import CampaignDelete from "@/components/CampaignDelete";
import NavSelect from "@/components/NavSelect";
import { deleteDeals } from "./deals/actions";
import { STAGE_LABEL, campaignNames, daysSince, isDone, linkToken, listDeals, nextAction, stageOf, stepsDone, transferOverdue, waitingSince, type Stage, type Summary } from "@/lib/deals";
import { isLive, itemsOf, money, payAmount } from "@/lib/template";
import { fmtDate } from "@/lib/i18n";
import { getT } from "@/lib/lang";
import { origin } from "@/lib/url";

export const dynamic = "force-dynamic";

// The five stages of the process, in order. Each card answers "how many creators are here?".
const BUCKETS: { key: string; n: number; label: string; hint: string; stages: Stage[] }[] = [
  { key: "sign", n: 1, label: "Creator signs", hint: "Agreement + invoice", stages: ["sign", "changes"] },
  { key: "stamp", n: 2, label: "Approval and stamp", hint: "Our internal sign-off", stages: ["stamp"] },
  { key: "content", n: 3, label: "Content", hint: "Creator delivers", stages: ["content"] },
  { key: "transfer", n: 4, label: "Request transfer", hint: "Content done, not requested", stages: ["transfer"] },
  { key: "payout", n: 5, label: "Transfer pending", hint: "Requested, not yet paid", stages: ["payout"] },
];

const OWNER_LABEL = { you: "You", creator: "Creator", finance: "Finance", none: "" } as const;

type Search = { scope?: string; bucket?: string; q?: string; country?: string; todo?: string; campaign?: string; sort?: string };

// "?campaign=-" lists the deals that are in no campaign.
const NONE = "-";

export default async function Dashboard({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const { t, lang } = await getT();
  const scope = sp.scope === "all" ? "all" : "mine";
  const todoOnly = sp.todo === "1";
  const sort = ["date", "wait", "fee"].includes(sp.sort || "") ? (sp.sort as string) : "todo";
  const [all, linkBase] = await Promise.all([listDeals(), origin()]);

  // "My deals" follows the email when the deal has one, so a renamed account keeps its deals.
  const isMine = (d: Summary) => (d.manager_email ? d.manager_email === user.email : d.manager === user.name);
  const inScope = all.filter((d) => scope === "all" || isMine(d));
  const campaigns = campaignNames(inScope);
  const camp = sp.campaign || "";
  const inCampaign = (d: Summary) => !camp || (camp === NONE ? !d.campaign : d.campaign === camp);
  // Everything below (counts, pipeline, rows) follows the chosen campaign.
  const scoped = inScope.filter(inCampaign);
  const active = scoped.filter((d) => !isDone(d));
  const mine = (d: Summary) => nextAction(d, d.vp).owner === "you";
  const perCreator = new Map<string, number>();
  for (const d of all) perCreator.set(d.fields.handle.toLowerCase(), (perCreator.get(d.fields.handle.toLowerCase()) ?? 0) + 1);
  const term = (sp.q || "").trim().toLowerCase();

  const rows = scoped
    .filter((d) => {
      const stage = stageOf(d);
      if (sp.bucket === "done") {
        if (!isDone(d)) return false;
      } else if (sp.bucket === "draft") {
        if (stage !== "draft") return false;
      } else if (sp.bucket) {
        if (!BUCKETS.find((b) => b.key === sp.bucket)?.stages.includes(stage)) return false;
      } else if (isDone(d)) return false; // default view: everything still in progress
      if (todoOnly && !mine(d)) return false;
      if (sp.country && d.fields.country !== sp.country) return false;
      if (term && !`${d.fields.handle} ${d.fields.talentName} ${d.fields.product} ${d.manager} ${d.campaign ?? ""}`.toLowerCase().includes(term)) return false;
      return true;
    })
    // Things you must do first, then whatever has been waiting longest.
    .sort((a, b) => {
      const contract = (d: Summary) => d.signed_at ?? d.sent_at ?? d.created_at;
      if (sort === "date") return contract(b).localeCompare(contract(a));
      if (sort === "wait") return waitingSince(a).localeCompare(waitingSince(b));
      if (sort === "fee") return (payAmount(b) || 0) - (payAmount(a) || 0);
      // Default: things you must do first, then whatever has been waiting longest.
      return Number(mine(b)) - Number(mine(a)) || waitingSince(a).localeCompare(waitingSince(b));
    });

  // The default view is one group per stage, in process order, so each stage can show what matters at that point.
  // Drafts, completed deals and a single picked stage stay as one plain list.
  const staged = sp.bucket !== "draft" && sp.bucket !== "done";
  const groups: { key: string; n: number; label: string; rows: Summary[] }[] = staged
    ? BUCKETS.map((b) => ({ key: b.key, n: b.n, label: b.label, rows: rows.filter((d) => b.stages.includes(stageOf(d))) })).filter((g) => g.rows.length > 0)
    : [{ key: "", n: 0, label: "", rows }];

  const href = (patch: Partial<Search>) => {
    const next = { scope, bucket: sp.bucket, q: sp.q, country: sp.country, todo: sp.todo, campaign: sp.campaign, sort: sp.sort, ...patch };
    const qs = Object.entries(next)
      .filter(([k, v]) => v && !(k === "scope" && v === "mine"))
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join("&");
    return qs ? `/?${qs}` : "/";
  };
  const countries = [...new Set(scoped.map((d) => d.fields.country).filter(Boolean))].sort();
  const todoCount = active.filter(mine).length;
  // Every draft waiting for review in this view, whoever the creator is; the longest-waiting first.
  const queue = scoped
    .flatMap((d) => (d.reviews ?? []).map((r) => ({ ...r, id: d.id, handle: d.fields.handle, campaign: d.campaign, manager: d.manager, days: daysSince(r.at) })))
    .sort((a, b) => a.at.localeCompare(b.at));

  return (
    <>
      <header className="lhead">
        <h1>{t("Agreements")}</h1>
        <dl className="lstats">
          <div>
            <dd>{active.length}</dd>
            <dt>{t("In progress")}</dt>
          </div>
          <div className={todoCount ? "mine" : ""}>
            <dd>{todoCount}</dd>
            <dt>{t("Need you")}</dt>
          </div>
          <div>
            <dd>{scoped.filter(isDone).length}</dd>
            <dt>{t("Completed")}</dt>
          </div>
          <div>
            <dd>{new Set(scoped.map((d) => d.fields.handle.toLowerCase())).size}</dd>
            <dt>{t("Creators")}</dt>
          </div>
        </dl>
        <Link href={camp && camp !== NONE ? `/deals/new?campaign=${encodeURIComponent(camp)}` : "/deals/new"} className="btn btn-primary">
          {t("+ New agreement")}
        </Link>
      </header>

      <div className="toolbar">
        <div className="seg" role="group" aria-label="Scope">
          <Link href={href({ scope: "mine" })} className={scope === "mine" ? "seg-item active" : "seg-item"}>
            {t("My deals")}
          </Link>
          <Link href={href({ scope: "all" })} className={scope === "all" ? "seg-item active" : "seg-item"}>
            {t("All managers")}
          </Link>
        </div>
        <form className="search" action="/">
          {scope === "all" && <input type="hidden" name="scope" value="all" />}
          {sp.bucket && <input type="hidden" name="bucket" value={sp.bucket} />}
          {todoOnly && <input type="hidden" name="todo" value="1" />}
          {camp && <input type="hidden" name="campaign" value={camp} />}
          {sp.sort && <input type="hidden" name="sort" value={sp.sort} />}
          <input name="q" defaultValue={sp.q || ""} placeholder={t("Search creator, product, manager")} aria-label="Search" />
          <select name="country" defaultValue={sp.country || ""} aria-label="Country">
            <option value="">{t("All countries")}</option>
            {countries.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <button className="btn btn-sm">{t("Filter")}</button>
        </form>
        {(campaigns.length > 0 || camp) && (
          <NavSelect
            label={t("Campaign")}
            value={camp}
            options={[
              { value: "", label: `${t("All")} (${inScope.length})`, href: href({ campaign: undefined }) },
              ...campaigns.map((c) => ({ value: c, label: `${c} (${inScope.filter((d) => d.campaign === c).length})`, href: href({ campaign: c }) })),
              { value: NONE, label: `${t("No campaign")} (${inScope.filter((d) => !d.campaign).length})`, href: href({ campaign: NONE }) },
            ]}
          />
        )}
        <NavSelect
          label={t("Sort")}
          value={sort}
          options={[
            { value: "todo", label: t("My to-dos first"), href: href({ sort: undefined }) },
            { value: "date", label: t("Newest contract"), href: href({ sort: "date" }) },
            { value: "wait", label: t("Waiting longest"), href: href({ sort: "wait" }) },
            { value: "fee", label: t("Highest fee"), href: href({ sort: "fee" }) },
          ]}
        />
      </div>

      {camp && camp !== NONE && (
        <p className="camp-summary">
          <strong>{camp}</strong> · {t("{n} agreements", { n: scoped.length })} · {t("{n} creators", { n: new Set(scoped.map((d) => d.fields.handle.toLowerCase())).size })} · {t("Total fee")}{" "}
          {(["USD", "GBP", "EUR"] as const)
            .map((cur) => [cur, scoped.filter((d) => !d.cancelled_at && d.fields.currency === cur).reduce((n, d) => n + (payAmount(d) || 0), 0)] as const)
            .filter(([, sum]) => sum > 0)
            .map(([cur, sum]) => money(sum, cur))
            .join(" + ") || "—"}{" "}
          · {t("Videos {a}/{b}", { a: scoped.reduce((n, d) => n + d.vp.done, 0), b: scoped.reduce((n, d) => n + d.vp.total, 0) })} · <CampaignDelete name={camp} count={all.filter((d) => d.campaign === camp).length} />
        </p>
      )}

      {queue.length > 0 && (
        <details className="rq" open>
          <summary>
            <span className="rq-label">{t("Needs your action")}</span>
            <span className="rq-pill">{t("{n} draft(s) to review", { n: queue.length })}</span>
          </summary>
          <p className="rq-hint">{t("Approved drafts can be posted right away. Requested changes go back to the creator with your notes.")}</p>
          <ul className="rq-list">
            {queue.slice(0, 5).map((q) => (
              <li key={q.draftId}>
                <span className="rq-who">
                  <strong>@{q.handle}</strong>
                  <span className="rq-meta">
                    {q.campaign ? `${q.campaign} · ` : ""}
                    {q.product ? `${q.product} · ` : ""}
                    {t("Video {n}", { n: q.n })} · {q.version > 1 ? t("Version {n}", { n: q.version }) : t("first draft")} · {q.days === 0 ? t("sent today") : t("sent {n}d ago", { n: q.days })}
                    {scope === "all" && ` · ${q.manager}`}
                  </span>
                </span>
                <Link href={`/deals/${q.id}?tab=videos`} className="rq-btn">
                  {t("Review draft")}
                </Link>
              </li>
            ))}
          </ul>
          {queue.length > 5 && (
            <details className="rq-more">
              <summary>{t("Show {n} more", { n: queue.length - 5 })}</summary>
              <ul className="rq-list">
                {queue.slice(5).map((q) => (
              <li key={q.draftId}>
                <span className="rq-who">
                  <strong>@{q.handle}</strong>
                  <span className="rq-meta">
                    {q.campaign ? `${q.campaign} · ` : ""}
                    {q.product ? `${q.product} · ` : ""}
                    {t("Video {n}", { n: q.n })} · {q.version > 1 ? t("Version {n}", { n: q.version }) : t("first draft")} · {q.days === 0 ? t("sent today") : t("sent {n}d ago", { n: q.days })}
                    {scope === "all" && ` · ${q.manager}`}
                  </span>
                </span>
                <Link href={`/deals/${q.id}?tab=videos`} className="rq-btn">
                  {t("Review draft")}
                </Link>
              </li>
                ))}
              </ul>
            </details>
          )}
        </details>
      )}

      <Link href={href({ todo: todoOnly ? undefined : "1" })} className={`todo-banner${todoOnly ? " active" : ""}${todoCount ? "" : " clear"}`}>
        <span className="todo-n">{todoCount}</span>
        <span>
          <strong>{t(todoCount === 1 ? "deal needs your action" : "deals need your action")}</strong>
          <span className="muted"> · {t("{n} waiting on the creator or finance", { n: active.length - todoCount })}</span>
        </span>
        <span className="todo-toggle">{todoOnly ? t("Show all") : t("Show only these")}</span>
      </Link>

      <div className="pipeline">
        {BUCKETS.map((b) => {
          const inStage = scoped.filter((d) => b.stages.includes(stageOf(d)));
          const need = inStage.filter(mine).length;
          const on = sp.bucket === b.key;
          return (
            <Link key={b.key} href={href({ bucket: on ? undefined : b.key })} className={on ? "bucket active" : "bucket"}>
              <span className="bucket-step">{t("Step {n}", { n: b.n })}</span>
              <span className="bucket-n">{inStage.length}</span>
              <span className="bucket-label">{t(b.label)}</span>
              <span className="bucket-hint">{need > 0 ? <span className="need">{t("{n} need you", { n: need })}</span> : t(b.hint)}</span>
            </Link>
          );
        })}
      </div>
      <p className="subfilters">
        <Link href={href({ bucket: undefined })} className={!sp.bucket ? "active" : ""}>
          {t("In progress ({n})", { n: active.length })}
        </Link>
        <Link href={href({ bucket: "draft" })} className={sp.bucket === "draft" ? "active" : ""}>
          {t("Drafts ({n})", { n: scoped.filter((d) => stageOf(d) === "draft").length })}
        </Link>
        <Link href={href({ bucket: "done" })} className={sp.bucket === "done" ? "active" : ""}>
          {t("Completed ({n})", { n: scoped.filter(isDone).length })}
        </Link>
      </p>

      {rows.length === 0 ? (
        <div className="card empty">
          <p>{all.length === 0 ? t("No agreements yet.") : t("Nothing in this view.")}</p>
          {all.length === 0 && (
            <Link href="/deals/new" className="btn btn-primary">
              {t("Create the first agreement")}
            </Link>
          )}
        </div>
      ) : (
        <form action={deleteDeals}>
          <input type="hidden" name="back" value={href({})} />
          <DeleteSelected campaigns={campaigns} />
        {groups.map((g) => (
          <details key={g.key || "all"} className="sgroup" open>
            {/* Each stage folds away, so a long stage does not push the others off the screen. */}
            {g.key && (
              <summary className="sgroup-head">
                <span className="sgroup-step">{t("Step {n}", { n: g.n })}</span> {t(g.label)} <span className="sgroup-n">{g.rows.length}</span>
                {g.rows.filter(mine).length > 0 && <span className="need">{t("{n} need you", { n: g.rows.filter(mine).length })}</span>}
              </summary>
            )}
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th className="pick">
                  <SelectAll />
                </th>
                <th>{t("Creator")}</th>
                <th>{t("Contract")}</th>
                <th>{g.key ? t("Where it stands") : t("Progress")}</th>
                <th>{t("Next step")}</th>
                <th>{t("Waiting")}</th>
                {scope === "all" && <th>{t("Manager")}</th>}
                <th />
              </tr>
            </thead>
            <tbody>
              {g.rows.map((d) => {
                const stage = stageOf(d);
                const next = nextAction(d, d.vp);
                const contracts = perCreator.get(d.fields.handle.toLowerCase()) ?? 1;
                const done = isDone(d);
                const days = daysSince(waitingSince(d));
                const plain = stage === "cancelled" || stage === "draft";
                return (
                  <tr key={d.id} className={next.owner === "you" ? "row-todo" : ""}>
                    <td className="pick">
                      <input type="checkbox" name="ids" value={d.id} data-handle={d.fields.handle} data-signed={d.signed_at ? "1" : "0"} data-mine={isMine(d) ? "1" : "0"} aria-label={`@${d.fields.handle}`} />
                    </td>
                    <td>
                      <Link href={`/deals/${d.id}`} className="strong">
                        @{d.fields.handle}
                      </Link>
                      {d.campaign && !camp && (
                        <div>
                          <Link href={href({ campaign: d.campaign })} className="camp-tag">
                            {d.campaign}
                          </Link>
                        </div>
                      )}
                      <div className="muted small">
                        {money(payAmount(d), d.fields.currency)}
                        {d.adjust && <span title={d.adjust.reason}> ({t("adjusted")})</span>}
                        {d.fields.commissionPct > 0 && ` + ${d.fields.commissionPct}%`} · {d.fields.country}
                      </div>
                      {contracts > 1 && (
                        <Link href={href({ q: d.fields.handle, bucket: undefined, todo: undefined, scope: "all" })} className="small linkish">
                          {t("{n} contracts", { n: contracts })}
                        </Link>
                      )}
                    </td>
                    <td>
                      {(d.fields.startDate || d.fields.endDate || !d.fields.invoiceOnly) && (
                        <div className="nowrap">
                          {fmtDate(lang, d.fields.startDate) || "—"} → {fmtDate(lang, d.fields.endDate) || "—"}
                        </div>
                      )}
                      {d.fields.invoiceOnly && (
                        <div className="small" style={{ marginTop: 4 }}>
                          <span className="kind-tag kind-inv">INVOICE</span>{d.fields.challenge && <> <span className="kind-tag">CHALLENGE</span></>}
                        </div>
                      )}
                      {isLive(d.fields) ? (
                        <div className="small" style={{ marginTop: 4 }}>
                          <span className="kind-tag">LIVE</span> {t("{hours} hours x {rate}", { hours: d.fields.hours || 0, rate: money(Number(d.fields.hourlyRate) || 0, d.fields.currency) })}
                        </div>
                      ) : (
                        <ul className="plist">
                          {itemsOf(d.fields).map((it, n) => (
                            <li key={n}>
                              <span className="pcount">{it.count}</span> <span className="pname">{it.product || "—"}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {d.custom > 0 && <span className="badge badge-warn" style={{ marginLeft: 0 }}>{t("Custom terms")}</span>}
                    </td>
                    <td>
                      {!g.key && (plain ? <span className="pill pill-neutral">{t(STAGE_LABEL[stage])}</span> : <Stepper done={stepsDone(d)} t={t} />)}
                      {!g.key && !plain && <div className="small stage-label">{t(STAGE_LABEL[stage])}</div>}
                      {/* Inside a stage group, show what matters at that stage instead of the same five dots on every row. */}
                      {g.key === "sign" && (
                        <div className="small">
                          {t("Sent {date}", { date: fmtDate(lang, d.sent_at) })}
                          <div className={stage === "changes" ? "late" : "muted"}>{stage === "changes" ? t("Creator requested changes") : d.viewed_at ? t("Opened, not signed") : t("Not opened yet")}</div>
                        </div>
                      )}
                      {g.key === "stamp" && (
                        <div className="small">
                          {t("Signed {date}", { date: fmtDate(lang, d.signed_at) })}
                          <div className="muted">{d.stamp_requested_at ? t("Stamp requested {date}", { date: fmtDate(lang, d.stamp_requested_at) }) : t("Stamp not requested yet")}</div>
                        </div>
                      )}
                      {g.key === "content" && isLive(d.fields) && <div className="small muted">{t("Livestream: {n} hours", { n: d.fields.hours || 0 })}</div>}
                      {g.key === "transfer" && <div className="small">{t("Content done {date}", { date: fmtDate(lang, d.content_done_at) })}</div>}
                      {g.key === "payout" && (
                        <div className="small">
                          {t("Requested {date}", { date: fmtDate(lang, d.payment_requested_at) })}
                          <div className={transferOverdue(d) ? "late" : "muted"}>{t("Expected {date}", { date: fmtDate(lang, d.payment_expected) })}</div>
                        </div>
                      )}
                      {(!g.key || g.key === "content") && d.signed_at && !d.cancelled_at && d.vp.total > 0 && (
                        <>
                          <div className="small muted nowrap">
                            {t("Posted {a}/{b}", { a: d.vp.done, b: d.vp.total })}
                            {g.key === "content" && d.fields.endDate ? ` · ${t("due {date}", { date: fmtDate(lang, d.fields.endDate) })}` : ""}
                          </div>
                          {!d.content_done_at && (
                            <div className="dstat">
                              {d.vp.pending > 0 && <span className="dchip mine">{t("To review {n}", { n: d.vp.pending })}</span>}
                              {d.vp.fix > 0 && <span className="dchip">{t("Awaiting new version {n}", { n: d.vp.fix })}</span>}
                              {d.vp.ready > 0 && <span className="dchip ok">{t("Approved, not posted {n}", { n: d.vp.ready })}</span>}
                              {d.vp.total - d.vp.done - d.vp.pending - d.vp.fix - d.vp.ready > 0 && (
                                <span className="dchip none">{t("No draft yet {n}", { n: d.vp.total - d.vp.done - d.vp.pending - d.vp.fix - d.vp.ready })}</span>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </td>
                    <td>
                      {next.owner !== "none" && (
                        <>
                          <span className={`who who-${next.owner}`}>{t(OWNER_LABEL[next.owner])}</span>
                          <span className="small"> {t(next.text, next.vars)}</span>
                        </>
                      )}
                      {!g.key && stage === "payout" && d.payment_expected && (
                        <div className={transferOverdue(d) ? "small late" : "small muted"}>{t("Expected {date}", { date: fmtDate(lang, d.payment_expected) })}</div>
                      )}
                    </td>
                    <td className={!done && stage !== "draft" && days >= 5 ? "late nowrap" : "nowrap"}>{done || stage === "draft" ? <span className="muted">—</span> : days === 0 ? t("today") : t("{n}d", { n: days })}</td>
                    {scope === "all" && <td className="small">{d.manager}</td>}
                    <td className="right nowrap">
                      {stage === "sign" && <CopyLink compact url={`${linkBase}/c/${linkToken(d)}`} />}{" "}
                      <Link href={`/deals/${d.id}`} className={next.owner === "you" ? "btn btn-sm btn-primary" : "btn btn-sm"}>
                        {t("Open")}
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
          </details>
        ))}
        </form>
      )}
    </>
  );
}
