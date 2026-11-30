"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { notifyDraft, notifySigned } from "@/lib/notify";
import { revalidatePath } from "next/cache";
import { encryptJson, sha256 } from "@/lib/crypto";
import { addDraft, getDealByToken, publishDraft, updateDeal } from "@/lib/deals";
import { cleanUrl } from "@/lib/url-check";
import { EMPTY_BILLING, canonicalDocument, type Billing, type Signature } from "@/lib/template";

export type CreatorResult = { error: string } | { ok: true };

const REQUIRED: (keyof Billing)[] = ["beneficiaryName", "beneficiaryAddress", "bankName", "accountNumber"];

export async function signDeal(
  token: string,
  rawBilling: Billing,
  sig: { signature: string; name: string; title: string; consent: boolean },
): Promise<CreatorResult> {
  const deal = await getDealByToken(token);
  if (!deal || !deal.sent_at || deal.cancelled_at) return { error: "This link is no longer active. Please contact your d'Alba manager." };
  if (deal.signed_at) return { error: "This agreement has already been signed." };

  const billing = { ...EMPTY_BILLING };
  for (const k of Object.keys(EMPTY_BILLING) as (keyof Billing)[]) billing[k] = String(rawBilling?.[k] ?? "").trim().slice(0, 300);
  if (REQUIRED.some((k) => !billing[k])) return { error: "Please complete the required payment details." };
  if (!billing.swift && !billing.routingNumber && !billing.iban) return { error: "Enter at least one of: routing number, SWIFT code or IBAN." };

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
export async function submitDraft(token: string, item: number, rawUrl: string, rawNote: string): Promise<CreatorResult> {
  const deal = await getDealByToken(token);
  if (!deal || !deal.signed_at || deal.cancelled_at) return { error: "This link is not active." };
  const url = cleanUrl(rawUrl);
  if (!url) return { error: "Paste the full link to your draft, starting with https://" };
  const res = await updateDeal(deal.id, "creator", (d) => {
    if (d.content_done_at) return { error: "The content is already confirmed. Contact your d'Alba manager." };
    const problem = addDraft(d, item, url, short(rawNote, 500));
    return problem ? { error: problem } : { event: "draft_submitted", detail: url };
  });
  if ("error" in res) return res;
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "";
  const saved = res.deal;
  after(async () => {
    try {
      await notifyDraft({ to: saved.manager_email ?? "", manager: saved.manager, handle: saved.fields.handle, draftUrl: url, dealUrl: `https://${host}/deals/${saved.id}` });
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
  const res = await updateDeal(deal.id, "creator", (d) => {
    const hit = (d.drafts ?? []).find((x) => x.id === draftId);
    if (!hit) return { error: "Draft not found." };
    if (hit.status !== "pending") return { error: "This draft was already reviewed." };
    d.drafts = (d.drafts ?? []).filter((x) => x.id !== draftId);
    return { event: "draft_withdrawn", detail: hit.url };
  });
  if ("error" in res) return res;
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
  const res = await updateDeal(deal.id, "creator", (d) => {
    const problem = publishDraft(d, draftId, url, spark, "creator");
    return problem ? { error: problem } : { event: "video_added", detail: url };
  });
  if ("error" in res) return res;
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
