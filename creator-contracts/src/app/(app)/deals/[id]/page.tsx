import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/session";
import ConfirmButton from "@/components/ConfirmButton";
import CopyLink from "@/components/CopyLink";
import StampUpload from "@/components/StampUpload";
import { ContractDoc, InvoiceDoc } from "@/components/Document";
import Stepper from "@/components/Stepper";
import { NO_VIDEOS, STAGE_LABEL, campaignNames, listDeals, billingOf, getDeal, linkToken, nextAction, stageOf, stepsDone, transferOverdue, videoGroups, videoProgress } from "@/lib/deals";
import VideoFlow from "@/components/VideoFlow";
import { EMPTY_BILLING, TOLD_MANAGER, payAmount, payFields, clauseState, defaultClauses, isLive, itemsOf, money } from "@/lib/template";
import { fmtDate, fmtWhen, type Lang, type T } from "@/lib/i18n";
import { getT } from "@/lib/lang";
import { origin } from "@/lib/url";
import { sheetConfigured } from "@/lib/sheets";
import PaymentRequest from "@/components/PaymentRequest";
import StampRequest from "@/components/StampRequest";
import DriveSave from "@/components/DriveSave";
import CampaignEdit from "@/components/CampaignEdit";
import AdjustFee from "@/components/AdjustFee";
import HomeLink from "@/components/HomeLink";
import { ensureCreator, homePath } from "@/lib/creators";
import ClauseChanges from "@/components/ClauseChanges";
import DeleteDeal from "@/components/DeleteDeal";
import { addVideoLink, reviewDraftAction, cancelDeal, clearPaymentRequest, markContentDone, markPaid, markStamped, reassignToMe, removeVideoLink, undoContentDone, undoStamped } from "../actions";

export const dynamic = "force-dynamic";

const EVENT_LABEL: Record<string, string> = {
  created: "Agreement created",
  edited: "Draft edited",
  link_created: "Creator link created",
  revised: "Agreement revised (link updated)",
  viewed: "Creator opened the link",
  changes_requested: "Creator requested changes",
  signed: "Creator signed",
  stamp_requested: "Company stamp requested",
  stamped: "Company stamp received",
  stamped_undone: "Company stamp step undone",
  stamped_uploaded: "Stamped PDF uploaded",
  invoice_issued: "Invoice issued",
  content_done: "Content confirmed complete",
  content_done_undone: "Content confirmation undone",
  payment_requested: "Transfer requested",
  payment_date_changed: "Expected transfer date changed",
  payment_request_cleared: "Transfer request undone",
  paid: "Marked as paid",
  cancelled: "Cancelled",
  reassigned: "Manager changed",
  video_added: "Video link added",
  campaign_set: "Campaign changed",
  fee_adjusted: "Amount to pay changed",
  creator_emailed: "Email sent to the creator",
  creator_email_failed: "Email to the creator failed",
  draft_submitted: "Creator sent a draft",
  draft_withdrawn: "Creator took a draft back",
  draft_approved: "Draft approved",
  draft_changes: "Changes requested on a draft",
  sheet_row_added: "Added to the work-request sheet",
  drive_uploaded: "Signed PDF saved to Google Drive",
  video_removed: "Video link removed",
};

function Step({ done, current, title, at, note, lang, children }: { done: boolean; current: boolean; title: string; at?: string | null; note?: string; lang: Lang; children?: React.ReactNode }) {
  return (
    <li className={done ? "step done" : current ? "step current" : "step"}>
      <span className="step-dot" aria-hidden>
        {done ? "✓" : ""}
      </span>
      <div className="step-main">
        <div className="step-title">
          {title}
          {done && at && <span className="muted small"> · {fmtWhen(lang, at)}</span>}
          {done && note && <span className="muted small"> · {note}</span>}
        </div>
        {current && children && <div className="step-body">{children}</div>}
      </div>
    </li>
  );
}

type Tab = "progress" | "videos" | "docs" | "log";

export default async function DealPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const { t, lang }: { t: T; lang: Lang } = await getT();
  const when = (d: string | null | undefined) => fmtWhen(lang, d);
  const longDate = (d: string | null | undefined) => fmtDate(lang, d);
  const medDate = longDate;
  const deal = await getDeal(id);
  if (!deal) notFound();
  const base = await origin();
  const events = [...deal.events].reverse();
  const f = deal.fields;
  const stage = stageOf(deal);
  const inv = f.invoiceOnly === true;
  const vp = deal.fields.invoiceOnly ? NO_VIDEOS : videoProgress(deal);
  const next = nextAction(deal, vp);
  const overdue = transferOverdue(deal);
  const billing = billingOf(deal);
  const link = `${base}/c/${linkToken(deal)}`;
  const creator = await ensureCreator(f.handle);
  const home = creator ? `${base}${homePath(creator)}` : "";
  const cancelled = !!deal.cancelled_at;
  // The page is split into tabs so reviewing drafts does not mean scrolling past everything else.
  const hasVideos = !cancelled && !inv;
  const tabs: { key: Tab; label: string; badge?: number }[] = [
    { key: "progress", label: "Progress" },
    ...(hasVideos ? [{ key: "videos" as Tab, label: isLive(f) ? "Live terms" : "Videos", badge: vp.pending || undefined }] : []),
    { key: "docs", label: "Documents" },
    { key: "log", label: "Activity" },
  ];
  const asked = (await searchParams).tab as Tab | undefined;
  const tab: Tab = tabs.some((x) => x.key === asked) ? asked! : "progress";
  const pendingBank = billing ? ([["routingNumber", "Routing number"], ["swift", "SWIFT code"]] as const).filter(([k]) => billing[k] === TOLD_MANAGER).map(([, label]) => label) : [];
  const signed = !!deal.signed_at;
  const custom = deal.clauses.filter((x) => clauseState(x) !== "standard");
  // An invoice-only deal has no clauses at all, which is not a "removed clause".
  const removed = deal.fields.invoiceOnly ? [] : defaultClauses(deal.fields.kind).filter((d) => !deal.clauses.some((x) => x.id === d.id));

  return (
    <>
      <p className="crumbs">
        <Link href="/">{t("← Agreements")}</Link>
      </p>
      <div className="page-head">
        <div>
          <h1>
            @{f.handle} {isLive(f) && <span className="kind-tag">LIVE</span>} {inv && <span className="kind-tag kind-inv">INVOICE</span>} {f.challenge && <span className="kind-tag">CHALLENGE</span>}
          </h1>
          <p className="muted">
            {money(payAmount(deal), f.currency)}
            {deal.adjust && ` (${t("adjusted")})`}
            {f.commissionPct > 0 && ` + ${f.commissionPct}% ${t("commission")}`} · {t("{a} to {b}", { a: medDate(f.startDate), b: medDate(f.endDate) })} · {f.country} · {t("Manager")}: {deal.manager}
            {deal.manager_email && ` (${deal.manager_email})`}
            {(deal.contact_email || f.creatorEmail) && ` · ${t("Creator email")}: ${deal.contact_email || f.creatorEmail}`}
            {(deal.manager_email ? deal.manager_email !== user.email : deal.manager !== user.name) && !cancelled && (
              <>
                {" "}
                <ConfirmButton action={reassignToMe.bind(null, id)} className="linkish" confirm={t("Make yourself the manager of this deal?")}>
                  {t("take over")}
                </ConfirmButton>
              </>
            )}
          </p>
          <CampaignEdit dealId={id} campaign={deal.campaign ?? ""} campaigns={campaignNames(await listDeals())} />
          {signed && !cancelled && !deal.paid_at && (
            <AdjustFee
              dealId={id}
              signed={money(f.fee, f.currency)}
              current={money(payAmount(deal), f.currency)}
              currency={f.currency}
              amount={deal.adjust?.amount ?? null}
              reason={deal.adjust?.reason ?? ""}
              onSheet={!!deal.request?.sheet_at}
            />
          )}
        </div>
        <div className="row">
          <span className="pill pill-neutral">{t(STAGE_LABEL[stage])}</span>
        </div>
      </div>

      <nav className="dtabs" aria-label={t("Sections")}>
        {tabs.map((x) => (
          <Link key={x.key} href={x.key === "progress" ? `/deals/${id}` : `/deals/${id}?tab=${x.key}`} className={tab === x.key ? "dtab active" : "dtab"} scroll={false}>
            {t(x.label)}
            {x.badge ? <span className="need">{x.badge}</span> : null}
          </Link>
        ))}
      </nav>

      {pendingBank.length > 0 && !deal.paid_at && (
        <div className="alert alert-warn">
          <strong>{t("Bank details to confirm with the creator")}</strong>
          <p style={{ margin: "4px 0 0" }}>{t("The creator did not have these and says they told you: {list}. Get them before the transfer request.", { list: pendingBank.map((x) => t(x)).join(", ") })}</p>
        </div>
      )}

      {tab === "progress" && (
        <>
      {home && !cancelled && deal.sent_at && (
        <section className="card">
          <h2>{t("Creator's home link")}</h2>
          <HomeLink url={home} handle={f.handle} />
        </section>
      )}

      {(custom.length > 0 || removed.length > 0) && (
        <div className="alert alert-info">
          <strong>{t("Custom terms.")}</strong>{" "}
          {custom.length > 0 && <>{t("Changed or added: {list}.", { list: custom.map((x) => x.title).join(", ") })} </>}
          {removed.length > 0 && <>{t("Removed: {list}.", { list: removed.map((x) => x.title).join(", ") })}</>}
          {!inv && <ClauseChanges clauses={deal.clauses} kind={f.kind} t={t} />}
        </div>
      )}

      {cancelled ? (
        <div className="alert alert-warn">{t("This deal was cancelled on {date}. The creator link no longer works.", { date: when(deal.cancelled_at) })}</div>
      ) : (
        <section className="card">
          <h2>{t("Progress")}</h2>
          {stage !== "draft" && <Stepper done={stepsDone(deal)} labels t={t} />}
          {next.owner !== "none" && (
            <p className={next.owner === "you" ? "nextup nextup-you" : "nextup"}>
              <strong>{t(next.owner === "you" ? "Your next step:" : next.owner === "creator" ? "Waiting on the creator:" : "Waiting on finance:")}</strong> {t(next.text, next.vars)}
            </p>
          )}
          <ol className="steps">
            <Step lang={lang} done={!!deal.sent_at} current={!deal.sent_at} title={t("Create the creator link")} at={deal.sent_at}>
              <p>{t("This is still a draft. Finish the terms, then create the link.")}</p>
              <Link href={`/deals/${id}/edit`} className="btn btn-primary">
                {t("Continue editing")}
              </Link>
            </Step>

            <Step lang={lang} done={signed} current={!!deal.sent_at && !signed} title={t("1. Creator signs the agreement and invoice")} at={deal.signed_at}>
              {deal.change_request ? (
                <div className="alert alert-warn">
                  <strong>{t("Changes requested")} · {when(deal.change_requested_at)}</strong>
                  <p className="pre">{deal.change_request}</p>
                  <Link href={`/deals/${id}/edit`} className="btn btn-primary btn-sm">
                    {t("Revise agreement")}
                  </Link>
                </div>
              ) : (
                <p>{deal.viewed_at ? t("Opened {date}, not signed yet.", { date: when(deal.viewed_at) }) : t("Not opened yet. Send this link to the creator.")}</p>
              )}
              <details className="altlink">
                <summary>{t("Link to this agreement only")}</summary>
                <p className="small muted">{t("Normally send the creator's home link above. Use this one only if you need a link that opens just this agreement.")}</p>
                <CopyLink url={link} />
              </details>
              <div className="row">
                <Link href={`/deals/${id}/edit`} className="btn btn-sm">
                  {t("Edit terms")}
                </Link>
                <ConfirmButton action={cancelDeal.bind(null, id)} className="btn btn-sm btn-danger" confirm={t("Cancel this deal? The creator link will stop working.")}>
                  {t("Cancel deal")}
                </ConfirmButton>
              </div>
            </Step>

            {inv && <Step lang={lang} done={signed} current={false} title={t("2. Internal approval and company stamp")} note={t("Not needed for an invoice")} />}
            {inv && <Step lang={lang} done={signed} current={false} title={t("3. Creator delivers the content")} note={t("Not needed for an invoice")} />}
            {!inv && (
            <Step lang={lang} done={!!deal.executed_at} current={stage === "stamp"} title={t("2. Internal approval and company stamp")} at={deal.executed_at}>
              <StampRequest
                dealId={id}
                handle={f.handle}
                folder={deal.folder ?? ""}
                requestedAt={deal.stamp_requested_at ? when(deal.stamp_requested_at) : ""}
                onSheet={!!deal.stamp_request?.sheet_at}
                sheetOn={sheetConfigured()}
              />
              <div className="row" style={{ marginTop: 14 }}>
                <ConfirmButton action={markStamped.bind(null, id)} className={deal.stamp_requested_at ? "btn btn-primary" : "btn"}>
                  {t("Company stamp received")}
                </ConfirmButton>
                <a href={`/api/deals/${id}/pdf`} className="btn">
                  {t("Download signed PDF")}
                </a>
              </div>
            </Step>

            )}

            {!inv && (
            <Step lang={lang} done={!!deal.content_done_at} current={stage === "content"} title={t("3. Creator delivers the content")} at={deal.content_done_at}>
              <p>
                {isLive(f)
                  ? t("When the creator has hosted the agreed {n} hours of livestreams, confirm it here.", { n: f.hours || 0 })
                  : `${t("Video links submitted: {a} of {b}.", { a: vp.done, b: vp.total })} ${t("Drafts: {a} to review, {b} awaiting a new version, {c} approved and not posted, {d} not sent yet.", { a: vp.pending, b: vp.fix, c: vp.ready, d: Math.max(0, vp.total - vp.done - vp.pending - vp.fix - vp.ready) })} ${t("When all {n} videos are posted and the creator has met the agreement, confirm it here.", { n: f.deliverableCount })}`}
              </p>
              <div className="row">
                <ConfirmButton action={markContentDone.bind(null, id)} className="btn btn-primary">
                  {t("Content complete")}
                </ConfirmButton>
                <ConfirmButton action={undoStamped.bind(null, id)} className="btn btn-sm btn-ghost" confirm={t("Undo the company stamp step?")}>
                  {t("Undo previous step")}
                </ConfirmButton>
              </div>
            </Step>

            )}

            <Step lang={lang} done={!!deal.payment_requested_at} current={stage === "transfer"} title={t("4. Request the transfer")} note={deal.payment_requested_at ? t("requested {a} · expected {b}", { a: longDate(deal.payment_requested_at), b: longDate(deal.payment_expected) }) : undefined}>
              <p>
                {t("Once you have requested the transfer of {amount} internally (invoice {no}), record the date you requested it and the date it is expected to go out.", {
                  amount: money(payAmount(deal), f.currency),
                  no: deal.invoice_number ?? "",
                })}
              </p>
              {inv && (
                <div className="row" style={{ marginBottom: 12 }}>
                  <DriveSave dealId={id} />
                  <a href={`/api/deals/${id}/pdf`} className="btn">
                    {t("Download invoice PDF")}
                  </a>
                </div>
              )}
              <PaymentRequest key={`${deal.folder ?? ""}:${payAmount(deal)}`} dealId={id} fields={payFields(deal)} videos={(deal.videos ?? []).map((v) => v.url)} saved={deal.request} folder={deal.folder} sheetOn={sheetConfigured()} />
              {!inv && (
                <ConfirmButton action={undoContentDone.bind(null, id)} className="btn btn-sm btn-ghost" confirm={t("Undo the content confirmation?")}>
                  {t("Undo previous step")}
                </ConfirmButton>
              )}
            </Step>

            <Step lang={lang} done={!!deal.paid_at} current={stage === "payout"} title={t("5. Transfer sent")} at={deal.paid_at}>
              <p>
                {t("Requested {date}. Expected transfer date:", { date: longDate(deal.payment_requested_at) })} <strong className={overdue ? "late" : ""}>{longDate(deal.payment_expected)}</strong>
                {overdue && <span className="late"> {t("(date has passed)")}</span>}
              </p>
              <div className="row">
                <ConfirmButton action={markPaid.bind(null, id)} className="btn btn-primary">
                  {t("Transfer sent")}
                </ConfirmButton>
                <ConfirmButton action={clearPaymentRequest.bind(null, id)} className="btn btn-sm btn-ghost" confirm={t("Undo the transfer request?")}>
                  {t("Undo request")}
                </ConfirmButton>
              </div>
              {deal.request?.folder && (
                <p className="small">
                  {t("Stamped copy")}:{" "}
                  <a href={deal.request.folder} target="_blank" rel="noopener noreferrer">
                    {deal.request.folder}
                  </a>
                </p>
              )}
              <details className="replace">
                <summary>{t("Edit the transfer request")}</summary>
                <PaymentRequest
                  dealId={id}
                  fields={f}
                  videos={(deal.videos ?? []).map((v) => v.url)}
                  requested={deal.payment_requested_at}
                  expected={deal.payment_expected}
                  saved={deal.request}
                  folder={deal.folder}
                  sheetOn={sheetConfigured()}
                />
              </details>
            </Step>
          </ol>
        </section>
      )}
        </>
      )}

      {tab === "videos" && (
        <>

      {!cancelled && isLive(f) && (
        <section className="card">
          <h2>
            {t("Live terms")} · {t("{a} to {b}", { a: medDate(f.startDate), b: medDate(f.endDate) })}
          </h2>
          <ul className="files">
            <li>
              {t("{hours} hours x {rate} = {total}", { hours: f.hours || 0, rate: money(Number(f.hourlyRate) || 0, f.currency), total: money(f.fee, f.currency) })}
            </li>
            {f.liveSchedule && <li>{f.liveSchedule}</li>}
            {f.sessionLength && <li>{f.sessionLength}</li>}
          </ul>
        </section>
      )}

      {!cancelled && !isLive(f) && !inv && (
        <section className="card" id="videos">
          <h2>
            {t("Videos")} · {t("{a} to {b}", { a: medDate(f.startDate), b: medDate(f.endDate) })}
            {signed && (
              <span className="muted small">
                {" "}
                · {t("{a} of {b} submitted", { a: vp.done, b: vp.total })}
                {vp.total - vp.done > 0 && ` · ${t("{n} left", { n: vp.total - vp.done })}`}
              </span>
            )}
          </h2>
          {signed ? (
            <>
              <p className="hint">{t("On their page (the same link they signed with) the creator sends a draft of each video. Approve it or ask for changes here. After approval they post it and send the link and Spark code.")}</p>
              <details className="altlink">
                <summary>{t("Link to this agreement only")}</summary>
                <p className="small muted">{t("Normally send the creator's home link above. Use this one only if you need a link that opens just this agreement.")}</p>
                <CopyLink url={link} />
              </details>
              <VideoFlow
                groups={videoGroups(deal)}
                role="manager"
                files={{ playBase: `/api/deals/${id}/draft` }}
                actions={{
                  review: reviewDraftAction.bind(null, id),
                  addVideo: addVideoLink.bind(null, id),
                  removeVideo: removeVideoLink.bind(null, id),
                }}
              />
            </>
          ) : (
            <ul className="files">
              {itemsOf(f).map((it, n) => (
                <li key={n}>
                  {it.count} x {it.product}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
        </>
      )}

      {tab === "docs" && (
        <>

      {signed && (
        <section className="card">
          <h2>{t("Files")}</h2>
          <ul className="files">
            <li>
              <a href={`/api/deals/${id}/pdf`}>{inv ? t("Confirmed invoice (PDF)") : t("Signed agreement + invoice (PDF)")}</a>
              <span className="muted small"> · {t("creator signature, no company stamp")}</span>
            </li>
            <li>
              {deal.stamped_pdf_name ? (
                <>
                  <a href={`/api/deals/${id}/stamped`}>{t("Stamped final agreement (PDF)")}</a>
                  <span className="muted small"> · {deal.stamped_pdf_name}</span>
                </>
              ) : (
                <span className="muted">{t("Stamped copy not uploaded (optional)")}</span>
              )}
              <details className="replace">
                <summary>{deal.stamped_pdf_name ? t("Replace file") : t("Upload a copy")}</summary>
                <StampUpload dealId={id} replace />
              </details>
            </li>
          </ul>
        </section>
      )}

      <details className="card" open={!signed}>
        <summary>
          <h2>{inv ? t("Invoice") : t("Agreement")}</h2>
        </summary>
        <div className="paper-wrap">
          <ContractDoc fields={f} clauses={deal.clauses} billing={billing} signature={deal.signature} />
          {(billing || inv) && <InvoiceDoc fields={payFields(deal)} billing={billing ?? EMPTY_BILLING} invoiceNumber={deal.invoice_number} issueDate={deal.signed_at} adjustReason={deal.adjust?.reason} />}
        </div>
      </details>
        </>
      )}

      {tab === "log" && (
        <>

      <section className="card">
        <h2>{t("Activity")}</h2>
        <ul className="events">
          {events.map((e, i2) => (
            <li key={i2}>
              <span className="muted small">{when(e.at)}</span>
              <span>
                {t(EVENT_LABEL[e.type] ?? e.type)}
                {e.detail && (e.type === "video_added" || e.type === "video_removed" || e.type.startsWith("draft_") || e.type.startsWith("creator_email") || e.type === "campaign_set" || e.type === "fee_adjusted") && <span className="muted small"> · {e.detail}</span>}
                <span className="muted small"> · {e.actor}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      {(deal.manager_email ? deal.manager_email === user.email : deal.manager === user.name) && <DeleteDeal dealId={id} handle={f.handle} signed={signed} />}
        </>
      )}
    </>
  );
}
