// 영상이 다른 사이트에서 재생(임베드) 가능한지 TikTok oEmbed로 확인
// { ok: true } 재생 가능 / { ok: false } 크리에이터가 막았거나 삭제·비공개 / { ok: null } 확인 실패
export const runtime = "nodejs";
const cache = new Map();

export async function GET(req) {
  const u = new URL(req.url);
  const id = (u.searchParams.get("id") || "").replace(/\D/g, "");
  const user = (u.searchParams.get("u") || "_").replace(/[^\w.\-]/g, "") || "_";
  if (!id) return Response.json({ ok: null });
  if (cache.has(id)) return Response.json(cache.get(id));
  let out = { ok: null };
  try {
    const target = `https://www.tiktok.com/@${user}/video/${id}`;
    const r = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(target)}`,
      { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(6000) });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.html) out = { ok: true, thumb: d.thumbnail_url || null };
    else if (r.status >= 400 && r.status < 500) out = { ok: false };
  } catch {}
  if (out.ok !== null) { if (cache.size > 5000) cache.clear(); cache.set(id, out); }
  return Response.json(out);
}
