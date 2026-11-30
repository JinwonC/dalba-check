import crypto from "node:crypto";
import { readText, writeText } from "./store";

// One home link per creator: /@handle/<code>. It lists every agreement and
// invoice we have with that TikTok handle, so the creator keeps a single link
// however many campaigns they work on.

export type Creator = { handle: string; code: string; created_at: string };

/** Lower-case handle with no "@"; "" if it cannot be a handle. */
export function handleKey(raw: string): string {
  let h = String(raw || "").trim();
  try {
    h = decodeURIComponent(h);
  } catch {
    return "";
  }
  h = h.replace(/^@+/, "").toLowerCase();
  return /^[a-z0-9._-]{1,80}$/.test(h) ? h : "";
}

const key = (h: string) => `creators/${h}.json`;
// No look-alike characters, so the code survives being read out or retyped.
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const newCode = () => [...crypto.randomBytes(8)].map((b) => ALPHABET[b % ALPHABET.length]).join("");

export async function getCreator(rawHandle: string): Promise<Creator | null> {
  const h = handleKey(rawHandle);
  if (!h) return null;
  const entry = await readText(key(h));
  return entry ? (JSON.parse(entry.text) as Creator) : null;
}

/** The creator's record, made on first use. Null if the handle cannot be used in a link. */
export async function ensureCreator(rawHandle: string): Promise<Creator | null> {
  const h = handleKey(rawHandle);
  if (!h) return null;
  const found = await getCreator(h);
  if (found) return found;
  const made: Creator = { handle: h, code: newCode(), created_at: new Date().toISOString() };
  await writeText(key(h), JSON.stringify(made));
  return made;
}

/** Give the creator a new home link; the old one stops working. */
export async function resetCreatorCode(rawHandle: string): Promise<Creator | null> {
  const h = handleKey(rawHandle);
  if (!h) return null;
  const old = await getCreator(h);
  const next: Creator = { handle: h, code: newCode(), created_at: old?.created_at ?? new Date().toISOString() };
  await writeText(key(h), JSON.stringify(next));
  return next;
}

/** True if `code` is this creator's current home code. */
export async function checkHome(rawHandle: string, code: string): Promise<Creator | null> {
  const c = await getCreator(rawHandle);
  if (!c || !code) return null;
  const a = crypto.createHash("sha256").update(String(code)).digest();
  const b = crypto.createHash("sha256").update(c.code).digest();
  return crypto.timingSafeEqual(a, b) ? c : null;
}

export const homePath = (c: Creator) => `/@${c.handle}/${c.code}`;
