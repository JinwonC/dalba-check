import nodemailer from "nodemailer";
import { findByEmail } from "./accounts";
import { bridgeConfigured, callBridge } from "./bridge";

// Notification email to a manager. If the manager has a staff account, it is
// sent from their own NAVER WORKS mailbox to themselves (so it is never treated
// as spam). Otherwise it falls back to the Google Apps Script bridge.

const SMTP_HOST = process.env.NW_SMTP_HOST || "smtp.worksmobile.com";
const SMTP_PORT = Number(process.env.NW_SMTP_PORT || 465);

export function emailRoute(to: string): "works" | "bridge" | "off" {
  if (findByEmail(to)) return "works";
  return bridgeConfigured() ? "bridge" : "off";
}

export async function sendToManager(to: string, subject: string, html: string): Promise<"works" | "bridge" | "off"> {
  const account = findByEmail(to);
  if (account) {
    const transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_PORT === 465,
      requireTLS: SMTP_PORT !== 465,
      auth: { user: account.email, pass: account.appPassword },
      connectionTimeout: 15000,
      socketTimeout: 20000,
    });
    await transporter.sendMail({ from: { name: "d'Alba Creator Contracts", address: account.email }, to: account.email, subject, html });
    return "works";
  }
  if (bridgeConfigured() && to) {
    await callBridge({ action: "email", to, subject, html });
    return "bridge";
  }
  return "off";
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export async function notifySigned(opts: { to: string; manager: string; handle: string; signer: string; dealUrl: string }): Promise<void> {
  if (!opts.to) return;
  const subject = `[d'Alba] @${opts.handle} 계약서 서명 완료 / signed`;
  const html = `<p>${esc(opts.manager)}님,</p>
<p><b>@${esc(opts.handle)}</b> (${esc(opts.signer)}) 님이 계약서와 인보이스에 서명했습니다.<br>다음 단계: 서명본을 내려받아 회사 직인을 받으세요.</p>
<p><b>@${esc(opts.handle)}</b> (${esc(opts.signer)}) has signed the agreement and invoice.<br>Next: download the signed PDF and get the company stamp.</p>
<p><a href="${esc(opts.dealUrl)}">${esc(opts.dealUrl)}</a></p>`;
  await sendToManager(opts.to, subject, html);
}

export async function notifyDraft(opts: { to: string; manager: string; handle: string; draftUrl: string; dealUrl: string }): Promise<void> {
  if (!opts.to) return;
  const subject = `[d'Alba] @${opts.handle} 드래프트 검토 요청 / draft to review`;
  const html = `<p>${esc(opts.manager)}님,</p>
<p><b>@${esc(opts.handle)}</b> 님이 영상 드래프트를 올렸습니다. 확인 후 승인하거나 수정 요청을 남겨주세요.<br>드래프트: <a href="${esc(opts.draftUrl)}">${esc(opts.draftUrl)}</a></p>
<p><b>@${esc(opts.handle)}</b> sent a video draft. Approve it or ask for changes.</p>
<p><a href="${esc(opts.dealUrl)}">${esc(opts.dealUrl)}</a></p>`;
  await sendToManager(opts.to, subject, html);
}

/**
 * Email to the creator, sent from their manager's own NAVER WORKS mailbox so a
 * reply goes straight to the manager. Skipped when the creator gave no email or
 * the manager has no staff account. Never throws: a failed email must not undo
 * the action that triggered it.
 */
export async function notifyCreator(opts: { managerEmail?: string; manager: string; to?: string; handle: string; kind: "feedback" | "approved" | "paid" | "adjusted"; homeUrl: string; detail?: string }): Promise<"sent" | "off" | "failed"> {
  const account = findByEmail(opts.managerEmail);
  const to = String(opts.to || "").trim();
  if (!account || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return "off";
  const copy = {
    feedback: { subject: "d'Alba: feedback on your draft", line: "We reviewed your draft and left feedback. Please open your page, check the notes on the video, and upload a new version in the same video card." },
    approved: { subject: "d'Alba: your draft is approved", line: "Your draft is approved. Please post the video, then open your page and enter the video link and its Spark code." },
    adjusted: { subject: "d'Alba: your payment amount was updated", line: "The amount to be paid for this work was updated. The new amount and the reason are below, and the updated invoice is on your page. If something looks wrong, reply to this email." },
    paid: { subject: "d'Alba: your payment has been sent", line: "Your payment has been sent. It can take a few business days to arrive, depending on your bank." },
  }[opts.kind];
  const html = `<p>Hi @${esc(opts.handle)},</p>
<p>${copy.line}</p>
${opts.detail ? `<p style="border-left:3px solid #f2c029;padding-left:10px;white-space:pre-wrap">${esc(opts.detail)}</p>` : ""}
<p><a href="${esc(opts.homeUrl)}">Open your d'Alba page</a></p>
<p>Questions? Just reply to this email.<br>${esc(opts.manager)}, d'Alba</p>`;
  try {
    const transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_PORT === 465,
      requireTLS: SMTP_PORT !== 465,
      auth: { user: account.email, pass: account.appPassword },
      connectionTimeout: 15000,
      socketTimeout: 20000,
    });
    await transporter.sendMail({ from: { name: `${opts.manager} (d'Alba)`, address: account.email }, to, subject: copy.subject, html });
    return "sent";
  } catch (e) {
    console.error("creator notification failed", e);
    return "failed";
  }
}
