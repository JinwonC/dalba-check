import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { checkHome, handleKey } from "@/lib/creators";
import { linkToken, listDeals, type Summary } from "@/lib/deals";
import { isLive, longDate, money } from "@/lib/template";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "d'Alba · your work with us", referrer: "no-referrer", robots: { index: false, follow: false } };

type Row = { d: Summary; todo: string | null; status: string; done?: boolean };

/** What the creator has to do on a deal (if anything), and where it stands. */
function rowOf(d: Summary): Row {
  const inv = d.fields.invoiceOnly === true;
  if (!d.signed_at) {
    if (d.change_requested_at) return { d, todo: null, status: "You asked for changes. Waiting for d'Alba to update it." };
    return { d, todo: inv ? "Add your payment details and confirm the invoice" : "Review and sign the agreement", status: "Waiting for you" };
  }
  if (d.paid_at) return { d, todo: null, status: `Paid ${longDate(d.paid_at.slice(0, 10))}`.trim(), done: true };
  if (d.payment_requested_at) return { d, todo: null, status: d.payment_expected ? `Payment in progress, expected ${longDate(d.payment_expected)}` : "Payment in progress" };
  if (inv) return { d, todo: null, status: "Invoice confirmed. Payment will be requested by d'Alba." };
  if (d.content_done_at) return { d, todo: null, status: "All content delivered. Payment will be requested by d'Alba." };
  if (isLive(d.fields)) return { d, todo: null, status: "Signed. Confirm each livestream session with your manager." };
  const { done, total, pending, ready, fix } = d.vp;
  const todo = [fix > 0 && `${fix} video${fix > 1 ? "s need" : " needs"} a new version after feedback`, ready > 0 && `${ready} approved video${ready > 1 ? "s" : ""} to post and send the link for`].filter(Boolean) as string[];
  const untouched = Math.max(0, total - done - pending - ready - fix);
  if (!todo.length && untouched > 0) todo.push(`${untouched} video draft${untouched > 1 ? "s" : ""} still to upload`);
  const status = [`${done} of ${total} videos posted`, pending > 0 && `${pending} in review`].filter(Boolean).join(" · ");
  return { d, todo: todo.length ? todo.join(" · ") : null, status };
}

export default async function CreatorHome({ params }: { params: Promise<{ handle: string; code: string }> }) {
  const { handle: raw, code } = await params;
  // Only "/@handle/code" is a creator home; anything else at this depth is not a page.
  if (!decodeURIComponent(raw).startsWith("@")) notFound();
  const handle = handleKey(raw);
  const creator = handle ? await checkHome(handle, code) : null;
  if (!creator) {
    return (
      <main className="creator">
        <div className="card notice">
          <h1>This link is not available</h1>
          <p>The link may have been replaced or is incorrect. Please ask your d&apos;Alba manager for your current link.</p>
        </div>
      </main>
    );
  }

  const rows = (await listDeals())
    .filter((d) => d.fields.handle.toLowerCase() === creator.handle && d.sent_at && !d.cancelled_at)
    .map(rowOf)
    // Things to do first, then the most recent.
    .sort((a, b) => Number(!!b.todo) - Number(!!a.todo) || (b.d.sent_at ?? "").localeCompare(a.d.sent_at ?? ""));
  const todo = rows.filter((r) => r.todo).length;
  // Paid work is finished: it moves to its own list at the bottom.
  const finished = rows.filter((r) => r.done);
  const active = rows.filter((r) => !r.done);
  const groups = new Map<string, Row[]>();
  for (const r of active) groups.set(r.d.campaign || "", [...(groups.get(r.d.campaign || "") ?? []), r]);
  // Campaigns with something to do come first; work in no campaign goes last.
  const order = [...groups.keys()].sort((a, b) => Number(!a) - Number(!b) || Number(groups.get(b)!.some((r) => r.todo)) - Number(groups.get(a)!.some((r) => r.todo)) || a.localeCompare(b));

  return (
    <main className="creator">
      <header className="hero">
        <p className="kicker">d&apos;Alba · your work with us</p>
        <h1>@{creator.handle}</h1>
        <p className="hero-sub">Everything you are doing with d&apos;Alba is on this page. Save this link: it is the only one you need, and new campaigns show up here too.</p>
        <dl className="hero-stats">
          <div>
            <dt>Need you</dt>
            <dd>{todo}</dd>
          </div>
          <div>
            <dt>In progress</dt>
            <dd>{active.length}</dd>
          </div>
          <div>
            <dt>Finished</dt>
            <dd>{finished.length}</dd>
          </div>
        </dl>
      </header>

      {rows.length === 0 && (
        <div className="card notice">
          <p>Nothing here yet. When d&apos;Alba sends you an agreement or invoice it will appear on this page.</p>
        </div>
      )}

      {order.map((name) => (
        <section key={name || "-"} className="card home-group">
          <h2>
            {name || (order.length > 1 ? "Other work" : "Your work")} <span className="pill pill-warn">In progress</span>
          </h2>
          <ul className="home-list">
            {groups.get(name)!.map(({ d, todo: t, status }) => (
              <li key={d.id} className={t ? "home-row todo" : "home-row"}>
                <Link href={`/c/${linkToken(d)}?home=${creator.code}`}>
                  <span className="home-title">
                    {d.fields.invoiceOnly ? "Invoice" : isLive(d.fields) ? "Livestream agreement" : "Video agreement"}
                    {d.fields.product && !d.fields.invoiceOnly ? ` · ${d.fields.product}` : ""}
                    <span className="muted"> · {money(d.fields.fee, d.fields.currency)}</span>
                  </span>
                  {t ? (
                    <span className="home-todo">
                      <b>To do</b> {t}
                    </span>
                  ) : (
                    <span className="home-status">{status}</span>
                  )}
                  {t && status !== "Waiting for you" && <span className="home-status">{status}</span>}
                  <span className="home-open">{t ? "Open →" : "View →"}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {active.length === 0 && finished.length > 0 && (
        <div className="card notice">
          <p>Nothing in progress right now. New campaigns will appear here.</p>
        </div>
      )}

      {finished.length > 0 && (
        <section className="card home-group home-finished">
          <h2>
            Finished <span className="pill pill-neutral">{finished.length}</span>
          </h2>
          <ul className="home-list">
            {finished.map(({ d, status }) => (
              <li key={d.id} className="home-row">
                <Link href={`/c/${linkToken(d)}?home=${creator.code}`}>
                  <span className="home-title">
                    {d.campaign ? `${d.campaign} · ` : ""}
                    {d.fields.invoiceOnly ? "Invoice" : isLive(d.fields) ? "Livestream agreement" : "Video agreement"}
                    {d.fields.product && !d.fields.invoiceOnly ? ` · ${d.fields.product}` : ""}
                    <span className="muted"> · {money(d.fields.fee, d.fields.currency)}</span>
                  </span>
                  <span className="home-status">{status}</span>
                  <span className="home-open">View →</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
