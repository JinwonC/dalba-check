import type { Metadata } from "next";
import { billingOf, draftPrefix, getDealByToken, updateDeal, videoGroups, videoProgress } from "@/lib/deals";
import { isInvoiceOnly, isLive, longDate, money, payFields } from "@/lib/template";
import VideoFlow from "@/components/VideoFlow";
import { LangProvider } from "@/components/Lang";
import { publishVideo, submitDraft, withdrawDraft, withdrawVideo } from "./actions";
import { ContractDoc, InvoiceDoc } from "@/components/Document";
import SignFlow from "./SignFlow";
import { checkHome, homePath } from "@/lib/creators";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "d'Alba agreement", referrer: "no-referrer" };

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="creator">{children}</main>;
}

export default async function CreatorPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ home?: string }> }) {
  const { token } = await params;
  const deal = await getDealByToken(token);
  // Opened from the creator's home page: offer the way back. The code is checked, so a deal link alone never reveals the home link.
  const sp = await searchParams;
  const owner = deal && sp.home ? await checkHome(deal.fields.handle, sp.home) : null;
  const back = owner ? (
    <p className="home-back">
      <a href={homePath(owner)}>← All my d&apos;Alba work</a>
    </p>
  ) : null;

  if (!deal || !deal.sent_at || deal.cancelled_at) {
    return (
      <Shell>
        <div className="card notice">
          <h1>This link is not available</h1>
          <p>The agreement may have been withdrawn or the link is incorrect. Please contact your d&apos;Alba manager.</p>
        </div>
      </Shell>
    );
  }

  const inv = isInvoiceOnly(deal.fields);
  if (deal.signed_at) {
    const billing = billingOf(deal)!;
    const vp = videoProgress(deal);
    const left = vp.total - vp.done;
    return (
      <Shell>
        {back}
        <header className="hero">
          <p className="kicker">d&apos;Alba · {inv ? "creator invoice" : "creator agreement"}</p>
          <h1>@{deal.fields.handle}</h1>
          <p className="hero-sub">
            {inv
              ? "Your invoice is confirmed and on file. There is nothing else you need to send here."
              : isLive(deal.fields)
              ? "Your agreement is signed and your invoice is on file. There is nothing else you need to send here. Confirm each livestream session with your d'Alba manager at least 24 hours ahead."
              : "Your agreement is signed and your invoice is on file. Each video has its own card below: upload a draft, we approve it or send feedback, you upload a new version in the same card if needed, then you post it and enter its link and Spark code. Keep this page's link."}
          </p>
          {!inv && !isLive(deal.fields) && (
          <dl className="hero-stats">
            <div>
              <dt>Videos posted</dt>
              <dd>
                {vp.done} / {vp.total}
              </dd>
            </div>
            <div>
              <dt>Left to post</dt>
              <dd>{left}</dd>
            </div>
            <div>
              <dt>Need your changes</dt>
              <dd>{vp.fix}</dd>
            </div>
            <div>
              <dt>Post by</dt>
              <dd className="hero-date">{longDate(deal.fields.endDate)}</dd>
            </div>
          </dl>
          )}
        </header>
        {!inv && !isLive(deal.fields) && (
        <section className="card">
          <h2>Your videos</h2>
          <LangProvider lang="en">
            <VideoFlow
              groups={videoGroups(deal)}
              role="creator"
              files={{ playBase: `/c/${token}/draft`, upload: deal.content_done_at ? undefined : { url: `/c/${token}/upload`, prefix: draftPrefix(deal.id) } }}
              actions={{
                submitDraft: submitDraft.bind(null, token),
                withdrawDraft: withdrawDraft.bind(null, token),
                publish: publishVideo.bind(null, token),
                removeVideo: deal.content_done_at ? undefined : withdrawVideo.bind(null, token),
              }}
            />
          </LangProvider>
        </section>
        )}
        {deal.adjust && (
          <div className="card adjust-note">
            <strong>Payment amount updated</strong>
            <p>
              {money(deal.fields.fee, deal.fields.currency)} → <b>{money(deal.adjust.amount, deal.fields.currency)}</b>
              {deal.adjust.reason ? ` · ${deal.adjust.reason}` : ""}
            </p>
            <p className="small muted">The updated invoice is below. If this looks wrong, contact your d&apos;Alba manager ({deal.manager}).</p>
          </div>
        )}
        <details className="card">
          <summary>
            <h2>{inv ? "Your invoice" : "Your signed agreement and invoice"}</h2>
          </summary>
          <p>
            <a className="btn" href={`/c/${token}/pdf`}>
              Download your copy (PDF)
            </a>
          </p>
          <div className="paper-wrap">
            <ContractDoc fields={deal.fields} clauses={deal.clauses} billing={billing} signature={deal.signature} />
            <InvoiceDoc fields={payFields(deal)} billing={billing} invoiceNumber={deal.invoice_number} issueDate={deal.signed_at} adjustReason={deal.adjust?.reason} />
          </div>
        </details>
      </Shell>
    );
  }

  if (!deal.viewed_at) {
    await updateDeal(deal.id, "creator", (d) => {
      if (d.viewed_at) return null;
      d.viewed_at = new Date().toISOString();
      return { event: "viewed" };
    });
  }

  return (
    <Shell>
      {back}
      <header className="hero">
        <p className="kicker">d&apos;Alba · {inv ? "creator invoice" : "creator agreement"}</p>
        <h1>@{deal.fields.handle}</h1>
        <p className="hero-sub">
          {inv
            ? "Add your payment details, check the invoice we prepared, and type your name to confirm. It takes about two minutes. No download or printing needed."
            : "Review the agreement, add your payment details, and type your name to sign. It takes about three minutes. No download or printing needed."}
        </p>
      </header>
      {deal.change_request && (
        <div className="alert alert-info">
          <strong>Your change request was sent to d&apos;Alba.</strong> Your manager will update the {inv ? "invoice" : "agreement"} at this same link.
          <p className="pre">{deal.change_request}</p>
        </div>
      )}
      <SignFlow token={token} fields={deal.fields} clauses={deal.clauses} manager={deal.manager} campaign={deal.campaign} />
    </Shell>
  );
}
