"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { getT } from "@/lib/lang";
import { campaignNames, cleanCampaign, listDeals, draftPrefix, type DraftNote, destroyDeal, getDeal, addVideo, createDeal, now, reviewDraft, stampedKey, updateDeal, type Deal } from "@/lib/deals";
import { bridgeConfigured, callBridge } from "@/lib/bridge";
import { cleanUrl } from "@/lib/url-check";
import { REQUEST_KINDS, requestText } from "@/lib/request-text";
import { appendRequestRow, sheetConfigured } from "@/lib/sheets";
import { removePrefix, writeBytes } from "@/lib/store";
import { ensureCreator, handleKey, homePath, resetCreatorCode } from "@/lib/creators";
import { notifyCreator } from "@/lib/notify";
import { origin } from "@/lib/url";
import { after } from "next/server";
import { defaultFields, joinNames, liveFee, money, payFields, type Clause, type Fields, type Item } from "@/lib/template";

function cleanFields(input: Partial<Fields>): Fields {
  const d = defaultFields();
  const str = (v: unknown, max = 300) => String(v ?? "").trim().slice(0, max);
  const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0);
  const handle = str(input.handle, 80).replace(/^@+/, "");
  const items: Item[] = (Array.isArray(input.items) ? input.items : [])
    .slice(0, 20)
    .map((i) => ({ product: str(i?.product, 200), count: Math.min(200, Math.round(num(i?.count))) }))
    .filter((i) => i.product || i.count);
  const kind = input.kind === "live" ? "live" : "video";
  const invoiceOnly = input.invoiceOnly === true;
  if (kind === "live") {
    const live: Fields = {
      ...d,
      kind,
      ...(invoiceOnly ? { invoiceOnly } : {}),
      handle,
      talentName: str(input.talentName, 120) || handle,
      creatorEmail: str(input.creatorEmail, 200),
      country: str(input.country, 20) || d.country,
      startDate: str(input.startDate, 10),
      endDate: str(input.endDate, 10),
      effectiveDate: str(input.startDate, 10),
      liveSchedule: str(input.liveSchedule, 300),
      sessionLength: str(input.sessionLength, 200) || "Minimum 1 hour per session",
      hourlyRate: num(input.hourlyRate),
      hours: num(input.hours),
      items: [],
      deliverableCount: 0,
      deliverableType: "TikTok Live",
      product: "",
      paidUsageDays: 0,
      currency: (["USD", "GBP", "EUR"] as const).includes(input.currency as Fields["currency"]) ? (input.currency as Fields["currency"]) : "USD",
      fee: 0,
      commissionPct: invoiceOnly ? 0 : num(input.commissionPct),
      invoiceDescription: "Livestream hourly service",
    };
    live.fee = liveFee(live);
    return live;
  }
  if (invoiceOnly) {
    // Only what the invoice shows; products and video counts are optional.
    const challenge = input.challenge === true;
    if (challenge) items.length = 0;
    return {
      ...d,
      kind,
      invoiceOnly,
      ...(challenge ? { challenge } : {}),
      handle,
      talentName: str(input.talentName, 120) || handle,
      creatorEmail: str(input.creatorEmail, 200),
      country: str(input.country, 20) || d.country,
      startDate: str(input.startDate, 7),
      endDate: str(input.endDate, 7),
      items,
      deliverableCount: items.reduce((n, i) => n + i.count, 0),
      product: joinNames(items.map((i) => i.product).filter(Boolean)),
      paidUsageDays: 0,
      currency: (["USD", "GBP", "EUR"] as const).includes(input.currency as Fields["currency"]) ? (input.currency as Fields["currency"]) : "USD",
      fee: num(input.fee),
      commissionPct: 0,
      invoiceDescription: str(input.invoiceDescription, 200) || d.invoiceDescription,
    };
  }
  return {
    kind,
    handle,
    talentName: str(input.talentName, 120) || handle,
    creatorEmail: str(input.creatorEmail, 200),
    country: str(input.country, 20) || d.country,
    effectiveDate: str(input.effectiveDate, 10),
    // Video content is agreed by month, not by day: "2026-11".
    startDate: str(input.startDate, 7),
    endDate: str(input.endDate, 7),
    items,
    deliverableCount: items.reduce((n, i) => n + i.count, 0),
    deliverableType: str(input.deliverableType, 120) || d.deliverableType,
    paidUsageDays: Math.round(num(input.paidUsageDays)),
    product: joinNames(items.map((i) => i.product)),
    currency: (["USD", "GBP", "EUR"] as const).includes(input.currency as Fields["currency"]) ? (input.currency as Fields["currency"]) : "USD",
    fee: num(input.fee),
    commissionPct: num(input.commissionPct),
    invoiceDescription: str(input.invoiceDescription, 200) || d.invoiceDescription,
  };
}

function cleanClauses(input: Clause[]): Clause[] {
  return (Array.isArray(input) ? input : [])
    .map((c) => ({
      id: String(c.id || "").slice(0, 60),
      title: String(c.title || "").trim().slice(0, 200),
      body: String(c.body || "").slice(0, 20000),
    }))
    .filter((c) => c.id && c.title && c.body.trim());
}

function missingForSend(f: Fields, clauses: Clause[]): string[] {
  const miss: string[] = [];
  if (f.kind === "live") {
    if (!f.handle) miss.push("TikTok handle");
    if (!f.startDate) miss.push("start date");
    if (!f.endDate) miss.push("end date");
    if (!(Number(f.hourlyRate) > 0)) miss.push("hourly rate");
    if (!(Number(f.hours) > 0)) miss.push("total hours");
    if (!f.invoiceOnly && !clauses.length) miss.push("at least one clause");
    return miss;
  }
  if (f.invoiceOnly) {
    if (!f.handle) miss.push("TikTok handle");
    if (!(f.fee > 0)) miss.push("fee");
    return miss;
  }
  if (!f.handle) miss.push("TikTok handle");
  if (!f.effectiveDate) miss.push("effective date");
  if (!f.startDate) miss.push("start date");
  if (!f.endDate) miss.push("end date");
  if (!f.items.length || f.items.some((i) => !i.product)) miss.push("product name");
  if (!f.items.length || f.items.some((i) => !i.count)) miss.push("number of videos per product");
  if (!(f.fee > 0)) miss.push("fee");
  if (!clauses.length) miss.push("at least one clause");
  return miss;
}

export type SaveResult = { error: string } | undefined;

/** Create or update a deal. With `send`, the creator link goes live. */
export async function saveDeal(id: string | null, rawFields: Partial<Fields>, rawClauses: Clause[], send: boolean, rawCampaign = ""): Promise<SaveResult> {
  const user = await requireUser();
  const fields = cleanFields(rawFields);
  // An invoice-only deal carries no agreement text.
  const clauses = fields.invoiceOnly ? [] : cleanClauses(rawClauses);
  const { t } = await getT();
  const campaign = await existingCampaign(rawCampaign);
  if (!fields.handle) return { error: t("Enter the creator's TikTok handle.") };
  if (send) {
    const miss = missingForSend(fields, clauses);
    if (miss.length) return { error: t("Before creating the link, fill in: {list}.", { list: miss.map((m) => t(m)).join(", ") }) };
  }

  let dealId = id;
  if (!dealId) {
    dealId = (await createDeal(user.name, user.email, fields, clauses, send, campaign)).id;
  } else {
    const res = await updateDeal(dealId, user.name, (d) => {
      if (d.signed_at) return { error: "This agreement is already signed and can no longer be edited." };
      if (d.cancelled_at) return { error: "This deal is cancelled." };
      const wasSent = !!d.sent_at;
      d.fields = fields;
      d.clauses = clauses;
      d.campaign = campaign || undefined;
      // Editing a live agreement resets "opened" so the creator re-reviews the new version.
      d.change_request = null;
      d.change_requested_at = null;
      d.viewed_at = null;
      if (send && !wasSent) d.sent_at = now();
      return { event: wasSent ? "revised" : send ? "link_created" : "edited" };
    });
    if ("error" in res) return { error: t(res.error) };
  }
  revalidatePath("/");
  redirect(`/deals/${dealId}`);
}

/** "1. @name" lines or a comma list to handles: no numbering, no "@", no repeats. */
function parseHandles(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(raw || "").slice(0, 20000).split(/[\n,]/)) {
    const h = part.replace(/^\s*\d+\s*[.)]\s*/, "").trim().replace(/^@+/, "").trim();
    if (!h || seen.has(h.toLowerCase())) continue;
    seen.add(h.toLowerCase());
    out.push(h);
  }
  return out;
}

/** The same invoice for several creators: one invoice-only deal per handle, all in one campaign. */
export async function saveInvoicesBulk(rawFields: Partial<Fields>, rawHandles: string, send: boolean, rawCampaign = ""): Promise<SaveResult> {
  const user = await requireUser();
  const { t } = await getT();
  const handles = parseHandles(rawHandles);
  if (!handles.length) return { error: t("Enter the creator's TikTok handle.") };
  if (handles.length > 100) return { error: t("Up to 100 creators at a time.") };
  const bad = handles.filter((h) => !handleKey(h));
  if (bad.length) return { error: t("These are not TikTok handles (letters, numbers, dots and underscores only): {list}", { list: bad.join(", ") }) };
  const base = cleanFields({ ...rawFields, invoiceOnly: true, handle: handles[0], talentName: "", creatorEmail: "" });
  if (base.kind === "live") return { error: t("Several creators at once works for invoices only.") };
  if (send) {
    const miss = missingForSend(base, []);
    if (miss.length) return { error: t("Before creating the link, fill in: {list}.", { list: miss.map((m) => t(m)).join(", ") }) };
  }
  const campaign = await existingCampaign(rawCampaign);
  for (const h of handles) await createDeal(user.name, user.email, { ...base, handle: h, talentName: h }, [], send, campaign);
  revalidatePath("/");
  redirect("/");
}

async function change(id: string, fn: (d: Deal) => { error: string } | { event: string; detail?: string }) {
  const user = await requireUser();
  const res = await updateDeal(id, user.name, fn);
  if ("error" in res) throw new Error(res.error);
  revalidatePath("/");
  revalidatePath(`/deals/${id}`);
}

export type FolderResult = { error: string } | { url: string };

/** Put the creator-signed PDF in the team Google Drive (one folder per contract) and return the folder link. */
export async function uploadSignedToDrive(id: string): Promise<FolderResult> {
  const user = await requireUser();
  const { t } = await getT();
  if (!bridgeConfigured()) return { error: t("Google Drive is not connected. Paste the folder link yourself.") };
  const deal = await getDeal(id);
  if (!deal) return { error: t("Deal not found.") };
  // Loaded only here so pages that share this file do not pull in the PDF engine.
  const { signedPdfBytes } = await import("@/lib/dealPdf");
  const { pdfFileName } = await import("@/lib/pdf");
  const pdf = await signedPdfBytes(deal);
  if (!pdf) return { error: t("The creator has not signed yet.") };
  try {
    const res = await callBridge({
      action: "upload",
      folderName: `@${deal.fields.handle} ${(deal.signed_at ?? "").slice(0, 10)} (${deal.id.slice(0, 6)})`,
      fileName: pdfFileName(deal.fields, "Signed"),
      data: pdf.toString("base64"),
      // Finance puts the stamped copy in this sub-folder. An invoice has nothing to stamp.
      subfolders: deal.fields.invoiceOnly ? [] : ["날인"],
    });
    const url = typeof res.url === "string" ? cleanUrl(res.url) : "";
    if (!url) return { error: t("Google Drive did not return a folder link.") };
    await updateDeal(id, user.name, (d) => {
      d.folder = url;
      return { event: "drive_uploaded", detail: url };
    });
    revalidatePath(`/deals/${id}`);
    return { url };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { error: /unknown action/.test(msg) ? t("Google Drive is not connected. Paste the folder link yourself.") : msg };
  }
}

export type StampResult = { error: string } | { ok: true; sheet: "added" | "off" | "failed" | "kept" };

/** Request the company stamp: records the folder link and adds a "계약서 상신" row to the work-request sheet. */
export async function requestStamp(id: string, rawFolder: string): Promise<StampResult> {
  const user = await requireUser();
  const { t } = await getT();
  const folder = cleanUrl(rawFolder);
  if (!folder) return { error: t("Paste the folder link that holds the signed agreement (starting with https://).") };
  let text = "";
  let already = false;
  const res = await updateDeal(id, user.name, (d) => {
    if (!d.signed_at) return { error: "The creator has not signed yet." };
    text = `계약서 1건 날인 요청 @${d.fields.handle}`;
    already = !!d.stamp_request?.sheet_at;
    d.folder = folder;
    d.stamp_requested_at ??= now();
    d.stamp_request = { text, sheet_at: d.stamp_request?.sheet_at };
    return { event: "stamp_requested", detail: folder };
  });
  if ("error" in res) return { error: t(res.error) };

  let sheet: "added" | "off" | "failed" | "kept" = already ? "kept" : "off";
  if (!already && sheetConfigured()) {
    try {
      await appendRequestRow({ date: now().slice(0, 10), requester: user.name, kind: "계약서 상신", text, folder });
      await updateDeal(id, user.name, (d) => {
        if (d.stamp_request) d.stamp_request.sheet_at = now();
        return { event: "sheet_row_added" };
      });
      sheet = "added";
    } catch (e) {
      console.error("stamp request sheet append failed", e);
      sheet = "failed";
    }
  }
  revalidatePath("/");
  revalidatePath(`/deals/${id}`);
  return { ok: true, sheet };
}

export async function markStamped(id: string) {
  await change(id, (d) => {
    if (!d.signed_at) return { error: "Not signed yet" };
    d.executed_at ??= now();
    return { event: "stamped" };
  });
}

export async function undoStamped(id: string) {
  await change(id, (d) => {
    if (d.content_done_at) return { error: "Content already confirmed" };
    d.executed_at = null;
    return { event: "stamped_undone" };
  });
}

export async function markContentDone(id: string) {
  await change(id, (d) => {
    if (!d.executed_at) return { error: "Mark the company stamp as received first" };
    d.content_done_at ??= now();
    // Uploaded draft videos are only needed while the content is being reviewed.
    for (const x of d.drafts ?? []) x.file = undefined;
    return { event: "content_done" };
  });
  await removePrefix(draftPrefix(id));
}

export async function undoContentDone(id: string) {
  await change(id, (d) => {
    if (d.payment_requested_at) return { error: "Transfer already requested" };
    d.content_done_at = null;
    return { event: "content_done_undone" };
  });
}

const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(v).getTime());

export type TransferInput = { requested: string; expected: string; purpose: string; folder: string; kind: string };
export type TransferResult = { error: string } | { ok: true; sheet: "added" | "off" | "failed" | "kept" };

/**
 * Record the transfer request: when it was requested, when it is expected, the
 * purpose and the folder link of the stamped copy. The first time, the same
 * information is added to the internal work-request sheet (if connected).
 */
export async function setPaymentRequest(id: string, input: TransferInput): Promise<TransferResult> {
  const user = await requireUser();
  const { t } = await getT();
  const req = String(input.requested || "").trim();
  const exp = String(input.expected || "").trim();
  const purpose = String(input.purpose || "").trim().slice(0, 500);
  const folder = String(input.folder || "").trim() ? cleanUrl(input.folder) : "";
  const kind = (REQUEST_KINDS as readonly string[]).includes(input.kind) ? input.kind : REQUEST_KINDS[0];
  if (!isDate(req)) return { error: t("Enter the date the transfer was requested.") };
  if (!isDate(exp)) return { error: t("Enter the expected transfer date.") };
  if (exp < req) return { error: t("The expected date cannot be before the request date.") };
  if (!purpose) return { error: t("Enter the purpose and expected effect.") };
  if (!folder) return { error: t("Paste the folder link of the stamped agreement (starting with https://).") };

  let text = "";
  let alreadyOnSheet = false;
  const res = await updateDeal(id, user.name, (d) => {
    if (!d.content_done_at) return { error: "Confirm the content is complete first." };
    if (d.paid_at) return { error: "This deal is already marked as paid." };
    const first = !d.payment_requested_at;
    text = requestText(payFields(d), { purpose, expected: exp, videos: (d.videos ?? []).map((v) => v.url) });
    alreadyOnSheet = !!d.request?.sheet_at;
    d.payment_requested_at = req;
    d.payment_expected = exp;
    d.request = { kind, purpose, folder, text, sheet_at: d.request?.sheet_at };
    return { event: first ? "payment_requested" : "payment_date_changed", detail: `requested ${req}, expected ${exp}` };
  });
  if ("error" in res) return { error: t(res.error) };

  let sheet: "added" | "off" | "failed" | "kept" = alreadyOnSheet ? "kept" : "off";
  if (!alreadyOnSheet && sheetConfigured()) {
    try {
      await appendRequestRow({ date: req, requester: user.name, kind, text, folder });
      await updateDeal(id, user.name, (d) => {
        if (d.request) d.request.sheet_at = now();
        return { event: "sheet_row_added" };
      });
      sheet = "added";
    } catch (e) {
      console.error("work-request sheet append failed", e);
      sheet = "failed";
    }
  }
  revalidatePath("/");
  revalidatePath(`/deals/${id}`);
  return { ok: true, sheet };
}

export async function clearPaymentRequest(id: string) {
  await change(id, (d) => {
    if (d.paid_at) return { error: "Already marked as paid" };
    d.payment_requested_at = null;
    d.payment_expected = null;
    // Keep the purpose and folder link so they do not have to be typed again.
    return { event: "payment_request_cleared" };
  });
}

export async function markPaid(id: string) {
  await change(id, (d) => {
    if (!d.payment_requested_at) return { error: "Transfer not requested yet" };
    d.paid_at ??= now();
    return { event: "paid" };
  });
  await tellCreator(id, "paid");
}

/**
 * Change the amount to pay on a signed deal (or, with null, go back to the signed fee). The signed
 * agreement is untouched; the invoice and the transfer request use the new amount. No creator
 * confirmation is needed, but they are told.
 */
export async function adjustFee(id: string, amount: number | null, rawReason: string): Promise<{ error: string } | { ok: true }> {
  const user = await requireUser();
  const { t } = await getT();
  const reason = String(rawReason || "").trim().slice(0, 200);
  if (amount !== null) {
    if (!Number.isFinite(amount) || amount < 0 || amount > 10_000_000) return { error: t("Enter the new amount to pay.") };
    if (!reason) return { error: t("Enter the reason for the change.") };
  }
  let line = "";
  const res = await updateDeal(id, user.name, (d) => {
    if (!d.signed_at) return { error: "The creator has not signed yet." };
    if (d.paid_at) return { error: "This deal is already marked as paid." };
    if (amount === null || Math.round(amount * 100) === Math.round(d.fields.fee * 100)) {
      if (!d.adjust) return null;
      d.adjust = undefined;
      line = `${money(d.fields.fee, d.fields.currency)} (back to the signed amount)`;
      return { event: "fee_adjusted", detail: line };
    }
    const next = Math.round(amount * 100) / 100;
    d.adjust = { amount: next, reason, at: now(), by: user.name };
    line = `${money(d.fields.fee, d.fields.currency)} → ${money(next, d.fields.currency)}: ${reason}`;
    return { event: "fee_adjusted", detail: line };
  });
  if ("error" in res) return { error: t(res.error) };
  if (line) await tellCreator(id, "adjusted", line);
  revalidatePath("/");
  revalidatePath(`/deals/${id}`);
  return { ok: true };
}

/** Email the creator about a step, after the response has gone out. Uses the email they gave when signing. */
async function tellCreator(id: string, kind: "feedback" | "approved" | "paid" | "adjusted", detail?: string) {
  const base = await origin();
  after(async () => {
    const deal = await getDeal(id);
    const to = deal?.contact_email || deal?.fields.creatorEmail;
    if (!deal || !to) return;
    const creator = await ensureCreator(deal.fields.handle);
    const homeUrl = creator ? `${base}${homePath(creator)}` : base;
    const sent = await notifyCreator({ managerEmail: deal.manager_email, manager: deal.manager, to, handle: deal.fields.handle, kind, homeUrl, detail });
    if (sent !== "off") await updateDeal(id, "system", () => ({ event: sent === "sent" ? "creator_emailed" : "creator_email_failed", detail: kind }));
  });
}

export async function cancelDeal(id: string) {
  await change(id, (d) => {
    if (d.signed_at) return { error: "Signed agreements cannot be cancelled here" };
    d.cancelled_at = now();
    return { event: "cancelled" };
  });
}

export async function reassignToMe(id: string) {
  const user = await requireUser();
  await change(id, (d) => {
    d.manager = user.name;
    d.manager_email = user.email;
    return { event: "reassigned", detail: user.name };
  });
}

export type UploadResult = { error: string } | { ok: true };

/** Upload the company-stamped PDF that came back from the internal system. */
export async function uploadStamped(id: string, _prev: UploadResult | null, formData: FormData): Promise<UploadResult> {
  const user = await requireUser();
  const file = formData.get("file");
  const { t } = await getT();
  if (!(file instanceof File) || file.size === 0) return { error: t("Choose the stamped PDF file.") };
  if (file.size > 4 * 1024 * 1024) return { error: t("File is larger than 4 MB. Compress the PDF and try again.") };
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") return { error: t("That file is not a PDF.") };
  const name = file.name.slice(0, 200);
  // Check state first, store the file, then record it on the deal.
  const check = await updateDeal(id, user.name, (d) => (d.signed_at ? null : { error: "The creator has not signed yet." }));
  if ("error" in check) return { error: t(check.error) };
  await writeBytes(stampedKey(id), bytes, "application/pdf");
  const res = await updateDeal(id, user.name, (d) => {
    d.stamped_pdf_name = name;
    d.executed_at ??= now();
    return { event: "stamped_uploaded", detail: name };
  });
  if ("error" in res) return res;
  revalidatePath("/");
  revalidatePath(`/deals/${id}`);
  return { ok: true };
}

type VideoResult = { error: string } | { ok: true };

/** Record a posted-video link on the creator's behalf (for links sent outside the site). */
/** Approve a creator's draft, or send it back with feedback. */
export async function reviewDraftAction(id: string, draftId: string, approve: boolean, rawFeedback: string, rawNotes: Omit<DraftNote, "id">[] = []): Promise<VideoResult> {
  const user = await requireUser();
  const { t } = await getT();
  const feedback = String(rawFeedback || "").trim().slice(0, 2000);
  const unit = (v: unknown) => (typeof v === "number" && v >= 0 && v <= 1 ? Math.round(v * 1000) / 1000 : undefined);
  const notes = (Array.isArray(rawNotes) ? rawNotes : [])
    .slice(0, 40)
    .map((n) => {
      const x = unit(n?.x);
      const y = unit(n?.y);
      const w = unit(n?.w);
      const h = unit(n?.h);
      const box = x !== undefined && y !== undefined ? (w && h ? { x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) } : { x, y }) : {};
      return { t: Math.min(36000, Math.max(0, Math.round((Number(n?.t) || 0) * 10) / 10)), ...box, text: String(n?.text || "").trim().slice(0, 500) };
    })
    .filter((n) => n.text)
    .sort((a, b) => a.t - b.t);
  if (!approve && !feedback && !notes.length) return { error: t("Write what the creator should change.") };
  const res = await updateDeal(id, user.name, (d) => {
    const problem = reviewDraft(d, draftId, approve, feedback, user.name, notes);
    const summary = [feedback.slice(0, 200), notes.length ? `${notes.length} timed note(s)` : ""].filter(Boolean).join(" · ");
    return problem ? { error: problem } : { event: approve ? "draft_approved" : "draft_changes", detail: approve ? undefined : summary };
  });
  if ("error" in res) return { error: t(res.error) };
  const timed = notes.map((n) => `${Math.floor(n.t / 60)}:${String(Math.floor(n.t % 60)).padStart(2, "0")}  ${n.text}`);
  await tellCreator(id, approve ? "approved" : "feedback", approve ? undefined : [feedback, ...timed].filter(Boolean).join("\n"));
  revalidatePath("/");
  revalidatePath(`/deals/${id}`);
  return { ok: true };
}

export async function addVideoLink(id: string, item: number, rawUrl: string, rawSpark = ""): Promise<VideoResult> {
  const user = await requireUser();
  const { t } = await getT();
  const url = cleanUrl(rawUrl);
  if (!url) return { error: t("Enter a full link starting with https://") };
  const res = await updateDeal(id, user.name, (d) => {
    if (!d.signed_at) return { error: "The creator has not signed yet." };
    const problem = addVideo(d, item, url, user.name, String(rawSpark || "").trim().slice(0, 300));
    return problem ? { error: problem } : { event: "video_added", detail: url };
  });
  if ("error" in res) return { error: t(res.error) };
  revalidatePath("/");
  revalidatePath(`/deals/${id}`);
  return { ok: true };
}

export async function removeVideoLink(id: string, videoId: string): Promise<VideoResult> {
  const user = await requireUser();
  const { t } = await getT();
  const res = await updateDeal(id, user.name, (d) => {
    const hit = (d.videos ?? []).find((v) => v.id === videoId);
    if (!hit) return { error: "Deal not found." };
    d.videos = (d.videos ?? []).filter((v) => v.id !== videoId);
    return { event: "video_removed", detail: hit.url };
  });
  if ("error" in res) return { error: t(res.error) };
  revalidatePath("/");
  revalidatePath(`/deals/${id}`);
  return { ok: true };
}

/** Replace a creator's home link (for when it was sent to the wrong person). */
export async function resetHomeLink(handle: string): Promise<void> {
  const user = await requireUser();
  const next = await resetCreatorCode(handle);
  if (next) console.log(`creator home link replaced: @${next.handle} by ${user.name} <${user.email}>`);
}

/** "rm launch" joins an existing "RM Launch" instead of becoming a second campaign. */
async function existingCampaign(raw: string): Promise<string> {
  const name = cleanCampaign(raw);
  if (!name) return "";
  return campaignNames(await listDeals()).find((c) => c.toLowerCase() === name.toLowerCase()) ?? name;
}

/** Delete a campaign: every agreement in it goes back to "no campaign". The agreements themselves are kept. */
export async function deleteCampaign(rawName: string): Promise<{ ok: true; count: number }> {
  const user = await requireUser();
  const name = cleanCampaign(rawName);
  let count = 0;
  if (name) {
    for (const s of await listDeals()) {
      if (s.campaign !== name) continue;
      const res = await updateDeal(s.id, user.name, (d) => {
        d.campaign = undefined;
        return { event: "campaign_set", detail: "-" };
      });
      if (!("error" in res)) count++;
      revalidatePath(`/deals/${s.id}`);
    }
  }
  revalidatePath("/");
  return { ok: true, count };
}

/** Put one or several deals in a campaign (or take them out with an empty name). Allowed at any stage. */
export async function setCampaign(ids: string[], rawName: string): Promise<{ ok: true; count: number }> {
  const user = await requireUser();
  const name = await existingCampaign(rawName);
  let count = 0;
  for (const id of [...new Set((ids || []).map(String))].slice(0, 200)) {
    const res = await updateDeal(id, user.name, (d) => {
      if ((d.campaign ?? "") === name) return null;
      d.campaign = name || undefined;
      return { event: "campaign_set", detail: name || "-" };
    });
    if (!("error" in res)) count++;
    revalidatePath(`/deals/${id}`);
  }
  revalidatePath("/");
  return { ok: true, count };
}

/** A deal belongs to the manager whose email is on it (or whose name is, for deals from before emails were recorded). */
const ownedBy = (d: { manager: string; manager_email?: string }, user: { name: string; email: string }) => (d.manager_email ? d.manager_email === user.email : d.manager === user.name);

/** Permanently delete a deal at any stage. The manager must type the creator's handle to confirm. */
export async function deleteDeal(id: string, typedHandle: string): Promise<{ error: string } | undefined> {
  const user = await requireUser();
  const { t } = await getT();
  const deal = await getDeal(id);
  if (!deal) return { error: t("Deal not found.") };
  if (!ownedBy(deal, user)) return { error: t("Only the manager of this agreement can delete it. Take it over first if it is now yours.") };
  if (String(typedHandle || "").trim().replace(/^@/, "").toLowerCase() !== deal.fields.handle.toLowerCase()) return { error: t("The handle does not match.") };
  console.log(`deal deleted: ${id} @${deal.fields.handle} by ${user.name} <${user.email}>`);
  await destroyDeal(id);
  revalidatePath("/");
  redirect("/");
}

/** Delete several deals at once from the dashboard. */
export async function deleteDeals(formData: FormData): Promise<void> {
  const user = await requireUser();
  const ids = [...new Set(formData.getAll("ids").map(String))].slice(0, 200);
  for (const id of ids) {
    const deal = await getDeal(id);
    // Other managers' agreements are left alone, even if they were ticked.
    if (!deal || !ownedBy(deal, user)) continue;
    console.log(`deal deleted: ${id} @${deal.fields.handle} by ${user.name} <${user.email}>`);
    await destroyDeal(id);
  }
  revalidatePath("/");
  const back = String(formData.get("back") || "/");
  redirect(back.startsWith("/") && !back.startsWith("//") ? back : "/");
}
