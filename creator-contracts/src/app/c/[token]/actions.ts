"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { notifyDraft, notifySigned } from "@/lib/notify";
import { revalidatePath } from "next/cache";
import { encryptJson, sha256 } from "@/lib/crypto";
import { addDraft, draftPrefix, getDealByToken, publishDraft, updateDeal, type DraftFile } from "@/lib/deals";
import { exists, remove } from "@/lib/store";
import { cleanUrl } from "@/lib/url-check";
import { EMPTY_BILLING, TOLD_MANAGER, US_REQUIRED, canonicalDocument, isUS, type Billing, type Signature } from "@/lib/template";

export type CreatorResult = { error: string } | { ok: true };

const REQUIRED: (keyof Billing)[] = ["beneficiaryName", "beneficiaryAddress", "bankName", "accountNumber"];

export async function signDeal(
  token: string,
  rawBilling: Billing,
  sig: { signature: string; name: string; title: string; consent: boolean; email?: string },
): Promise<CreatorResult> {
  const deal = await getDealByToken(token);
  if (!deal || !deal.sent_at || deal.cancelled_at) return { error: "This link is no longer active. Please contact your d'Alba manager." };
  if (deal.signed_at) return { error: "This agreement has already been signed." };

  const billing = { ...EMPTY_BILLING };
  for (const k of Object.keys(EMPTY_BILLING) as (keyof Billing)[]) billing[k] = String(rawBilling?.[k] ?? "").trim().slice(0, 300);
  if (REQUIRED.some((k) => !billing[k])) return { error: "Please complete the required payment details." };
  if (isUS(deal.fields)) {
    // US payments need all four; a routing number or SWIFT code the creator does not have is marked as told to the manager.
    const labels: Partial<Record<keyof Billing, string>> = { bankName: "bank name", accountNumber: "account number", routingNumber: "routing number", swift: "SWIFT code" };
    const missing = US_REQUIRED.filter((k) => !billing[k]).map((k) => labels[k]);
    if (missing.length) return { error: `Please enter your ${missing.join(", ")}. If you do not have a routing number or SWIFT code, tell your d'Alba manager and tick "I have told my manager".` };
    if (billing.routingNumber !== TOLD_MANAGER && !/^\d{9}$/.test(billing.routingNumber.replace(/[\s-]/g, ""))) return { error: "A US routing number has 9 digits. Please check it." };
    if (billing.swift !== TOLD_MANAGER && !/^[A-Za-z0-9]{8,11}$/.test(billing.swift.replace(/\s/g, ""))) return { error: "A SWIFT code has 8 or 11 letters and digits. Please check it." };
  } else if (!billing.swift && !billing.routingNumber && !billing.iban) return { error: "Enter at least one of: routing number, SWIFT code or IBAN." };
  const email = String(sig?.email ?? "").trim().slice(0, 200);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter your email address so we can send you updates." };

  const signature = String(sig?.signature ?? "").trim().slice(0, 120);
  const name = String(sig?.name ?? "").trim().slice(0, 120);
  const title = String(sig?.title ?? "").trim().slice(0, 120) || "Content Creator";
  if (!signature || !name) return { error: "Type your full legal name and your signature." };
  if (!sig?.consent) return { error: "Please confirm that you agree to sign electronically." };

  const h = await headers();
  const ip = (h.get("x-forwarded-for") || "").split(",")[0].trim();
  const userAgent = (h.get("user-agent") || "").slice(0, 300);
  const billingEnc = encryptJson(billing);

  // Re-checked inside the update so a double submit or a concurrent edit cannot slip through.
  const res = await updateDeal(deal.id, `creator:${name}`, (d) => {
    if (d.signed_at) return { error: "This agreement has already been signed." };
    if (d.cancelled_at) return { error: "This link is no longer active." };
    const signedAt = new Date().toISOString();
    const record: Signature = { signature, name, title, signedAt, ip, userAgent, docHash: sha256(canonicalDocument(d.fields, d.clauses)) };
    d.billing_enc = billingEnc;
    d.signature = record;
    d.signed_at = signedAt;
    d.contact_email = email;
    // No agreement to stamp and no content to wait for: an invoice goes straight to the transfer request.
    if (d.fields.invoiceOnly) {
      d.executed_at ??= signedAt;
      d.content_done_at ??= signedAt;
    }
    d.change_request = null;
    d.change_requested_at = null;
    d.invoice_number = `INV-${signedAt.slice(2, 4)}${signedAt.slice(5, 7)}-${sha256(d.id).slice(0, 6).toUpperCase()}`;
    return { event: "signed" };
  });
  if ("error" in res) return res;
  // Tell the manager, after the response has gone out so signing never waits on email.
  const host = h.get("x-forwarded-host") || h.get("host") || "";
  const signed = res.deal;
  after(async () => {
    try {
      await notifySigned({ to: signed.manager_email ?? "", manager: signed.manager, handle: signed.fields.handle, signer: name, dealUrl: `https://${host}/deals/${signed.id}` });
    } catch (e) {
      console.error("sign notification failed", e);
    }
  });
  revalidatePath(`/c/${token}`);
  return { ok: true };
}

export async function requestChanges(token: string, message: string): Promise<CreatorResult> {
  const deal = await getDealByToken(token);
  if (!deal || !deal.sent_at || deal.cancelled_at) return { error: "This link is no longer active." };
  if (deal.signed_at) return { error: "This agreement has already been signed." };
  const text = String(message ?? "").trim().slice(0, 2000);
  if (text.length < 5) return { error: "Please describe what should be changed." };
  const res = await updateDeal(deal.id, "creator", (d) => {
    if (d.signed_at) return { error: "This agreement has already been signed." };
    d.change_request = text;
    d.change_requested_at = new Date().toISOString();
    return { event: "changes_requested", detail: text };
  });
  if ("error" in res) return res;
  revalidatePath(`/c/${token}`);
  return { ok: true };
}

/** Creator pastes the link of a video they have posted. */
const short = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

/** Creator sends a draft of one video for review. */
export async function submitDraft(token: string, item: number, rawUrl: string, rawNote: string, upload?: DraftFile, revises?: string): Promise<CreatorResult> {
  const deal = await getDealByToken(token);
  if (!deal || !deal.signed_at || deal.cancelled_at) return { error: "This link is not active." };
  let file: DraftFile | undefined;
  if (upload) {
    // The file was uploaded by the browser; accept it only if it is in this deal's own folder and really there.
    const key = String(upload.key || "");
    if (!key.startsWith(draftPrefix(deal.id)) || key.includes("..") || !(await exists(key))) return { error: "The upload did not finish. Please try again." };
    file = { key, name: short(upload.name, 200) || "video", size: Number(upload.size) || 0, type: /^video\//.test(String(upload.type)) ? String(upload.type).slice(0, 60) : "video/mp4" };
  }
  const replaced: { removed?: string } = {};
  const url = file ? "" : cleanUrl(rawUrl);
  if (!file && !url) return { error: "Choose a video to upload, or paste the full link to your draft starting with https://" };
  const res = await updateDeal(deal.id, "creator", (d) => {
    if (d.content_done_at) return { error: "The content is already confirmed. Contact your d'Alba manager." };
    replaced.removed = undefined;
    const problem = addDraft(d, item, url, short(rawNote, 500), file, revises ? String(revises).slice(0, 40) : undefined, replaced);
    return problem ? { error: problem } : { event: "draft_submitted", detail: url || file?.name };
  });
  if ("error" in res) {
    if (file) await remove(file.key);
    return res;
  }
  if (replaced.removed) await remove(replaced.removed);
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "";
  const saved = res.deal;
  after(async () => {
    try {
      await notifyDraft({ to: saved.manager_email ?? "", manager: saved.manager, handle: saved.fields.handle, draftUrl: url || `https://${host}/deals/${saved.id}`, dealUrl: `https://${host}/deals/${saved.id}` });
    } catch (e) {
      console.error("draft notification failed", e);
    }
  });
  revalidatePath(`/c/${token}`);
  return { ok: true };
}

/** Creator takes back a draft that has not been reviewed yet. */
export async function withdrawDraft(token: string, draftId: string): Promise<CreatorResult> {
  const deal = await getDealByToken(token);
  if (!deal || !deal.signed_at || deal.cancelled_at) return { error: "This link is not active." };
  let gone: string | undefined;
  const res = await updateDeal(deal.id, "creator", (d) => {
    const hit = (d.drafts ?? []).find((x) => x.id === draftId);
    if (!hit) return { error: "Draft not found." };
    if (hit.status !== "pending") return { error: "This draft was already reviewed." };
    gone = hit.file?.key;
    d.drafts = (d.drafts ?? []).filter((x) => x.id !== draftId);
    return { event: "draft_withdrawn", detail: hit.url || hit.file?.name };
  });
  if ("error" in res) return res;
  if (gone) await remove(gone);
  revalidatePath(`/c/${token}`);
  return { ok: true };
}

/** Creator posted an approved draft: the video link and its Spark code. */
export async function publishVideo(token: string, draftId: string, rawUrl: string, rawSpark: string): Promise<CreatorResult> {
  const deal = await getDealByToken(token);
  if (!deal || !deal.signed_at || deal.cancelled_at) return { error: "This link is not active." };
  const url = cleanUrl(rawUrl);
  if (!url) return { error: "Paste the full link to your posted video, starting with https://" };
  const spark = short(rawSpark, 300);
  if (!spark) return { error: "Enter the Spark code for this video." };
  let posted: string | undefined;
  const res = await updateDeal(deal.id, "creator", (d) => {
    const problem = publishDraft(d, draftId, url, spark, "creator");
    if (problem) return { error: problem };
    // The video is live now, so the uploaded draft file is no longer needed.
    const draft = (d.drafts ?? []).find((x) => x.id === draftId);
    posted = draft?.file?.key;
    if (draft?.file) draft.file = undefined;
    return { event: "video_added", detail: url };
  });
  if ("error" in res) return res;
  if (posted) await remove(posted);
  revalidatePath(`/c/${token}`);
  return { ok: true };
}

/** Creator removes a link they submitted by mistake (not once the content is confirmed complete). */
export async function withdrawVideo(token: string, videoId: string): Promise<CreatorResult> {
  const deal = await getDealByToken(token);
  if (!deal || !deal.signed_at || deal.cancelled_at) return { error: "This link is not active." };
  const res = await updateDeal(deal.id, "creator", (d) => {
    if (d.content_done_at) return { error: "The content is already confirmed. Contact your d'Alba manager to change a link." };
    const hit = (d.videos ?? []).find((v) => v.id === videoId);
    if (!hit) return { error: "Link not found." };
    d.videos = (d.videos ?? []).filter((v) => v.id !== videoId);
    return { event: "video_removed", detail: hit.url };
  });
  if ("error" in res) return res;
  revalidatePath(`/c/${token}`);
  return { ok: true };
}
