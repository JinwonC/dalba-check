"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { bridgeConfigured, callBridge } from "@/lib/bridge";
import { requireUser } from "@/lib/session";
import { mutate } from "@/lib/store";
import { CHANNELS, CURRENCIES, GROUPS, ITEMS, MAX_ROWS, REQUESTED_KEY, type BoardRow, type Requested, type Similar } from "@/lib/af";

const fail = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  if (/unknown action/.test(m)) return "Apps Script가 예전 버전입니다. 새 Code.gs를 붙여넣고 새 버전으로 배포해 주세요.";
  if (/permission|권한|access/i.test(m)) return "Apps Script를 배포한 계정에 시트 권한이 없습니다. (" + m + ")";
  return m;
};

/** Where the rows would land, and rows already on the board for the same creator and month. */
export async function previewRequest(items: { payee: string; month: string }[]): Promise<{ next: number; similar: Similar[][] } | { error: string }> {
  await requireUser();
  if (!bridgeConfigured()) return { error: "Google 연동(Apps Script)이 설정되지 않았습니다." };
  try {
    const res = await callBridge({ action: "afPreview", items: items.slice(0, MAX_ROWS) });
    return { next: Number(res.next), similar: (res.similar as Similar[][]) || [] };
  } catch (e) {
    return { error: fail(e) };
  }
}

/** Adds the rows to the marketing board and remembers which uploads were requested. */
export async function submitRequest(rows: BoardRow[]): Promise<{ first: number; written: string[][] } | { error: string }> {
  const user = await requireUser();
  if (!bridgeConfigured()) return { error: "Google 연동(Apps Script)이 설정되지 않았습니다." };
  if (!rows.length || rows.length > MAX_ROWS) return { error: `한 번에 1~${MAX_ROWS}줄까지 신청할 수 있습니다.` };
  const clean: BoardRow[] = [];
  for (const r of rows) {
    const row = { item: String(r.item || ""), currency: String(r.currency || ""), product: String(r.product || ""), name: String(r.name || "").trim(), date: String(r.date || ""), channel: String(r.channel || ""), payee: String(r.payee || "").trim(), amount: Number(r.amount), note: String(r.note || "").trim(), group: String(r.group || ""), keys: (r.keys || []).map(String) };
    if (!row.name || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !row.payee || !(row.amount > 0) || !row.note) return { error: "이름, 집행일, 거래처명, 금액, 비고가 빠진 줄이 있습니다." };
    if (!CHANNELS.includes(row.channel) || !GROUPS.includes(row.group) || !CURRENCIES.includes(row.currency) || !ITEMS.some((x) => x.name === row.item)) return { error: "항목명, 채널명, 통화, 제품군 중 관리보드 목록에 없는 값이 있습니다." };
    clean.push(row);
  }
  let first: number;
  let written: string[][];
  try {
    const res = await callBridge({ action: "afRequest", rows: clean.map(({ keys, product, ...r }) => r) });
    first = Number(res.first);
    written = (res.rows as string[][]) || [];
  } catch (e) {
    return { error: fail(e) + " 입력이 됐는지 관리보드 맨 아래 줄을 먼저 확인해 주세요." };
  }
  const at = new Date().toISOString();
  await mutate<Requested>(REQUESTED_KEY, (cur) => {
    const next = { ...(cur || {}) };
    clean.forEach((r, i) => r.keys.forEach((k) => (next[k] = { row: first + i, at, by: user.name })));
    return next;
  });
  revalidatePath("/uploads");
  return { first, written };
}

/** Clears the "신청됨" mark (the board row itself is not touched). */
export async function unmarkRequested(keys: string[]): Promise<void> {
  await requireUser();
  await mutate<Requested>(REQUESTED_KEY, (cur) => {
    const next = { ...(cur || {}) };
    keys.forEach((k) => delete next[k]);
    return next;
  });
  revalidatePath("/uploads");
}

export async function refreshUploads() {
  revalidateTag("af-list");
  revalidatePath("/uploads");
}
