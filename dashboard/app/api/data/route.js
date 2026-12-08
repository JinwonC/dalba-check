// 브라우저 → (로그인 확인: middleware) → 이 라우트 → Cloudflare Worker /data/query
// Worker 읽기 키(DATA_API_KEY)는 Vercel 서버에만 있고 브라우저로 나가지 않는다.
import { NextResponse } from "next/server";

const OPS = new Set(["meta", "products", "daily", "videos", "creators", "product_perf", "video_daily",
  "posted", "review_set", "retainers", "retainer_save", "flagged", "reshoot_save", "creator_eval"]);

export async function POST(req) {
  const body = await req.json().catch(() => ({}));
  if (!OPS.has(body.op)) return NextResponse.json({ error: "unknown_op" }, { status: 400 });
  const url = (process.env.DATA_API_URL || "https://dalba-tts-webhook.misojinwon.workers.dev").replace(/\/$/, "");
  const key = process.env.DATA_API_KEY;
  if (!key) return NextResponse.json({ error: "DATA_API_KEY 환경변수가 없습니다" }, { status: 500 });
  const r = await fetch(url + "/data/query", {
    method: "POST", cache: "no-store",
    headers: { "content-type": "application/json", "x-dash-key": key },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  return new NextResponse(text, { status: r.status, headers: { "content-type": "application/json" } });
}
