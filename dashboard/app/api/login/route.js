import { NextResponse } from "next/server";
import { COOKIE, sessionToken, safeEqual } from "../../../lib/auth";

export async function POST(req) {
  const pw = process.env.DASHBOARD_PASSWORD;
  if (!pw) return NextResponse.json({ error: "DASHBOARD_PASSWORD 환경변수가 없습니다" }, { status: 500 });
  const { password } = await req.json().catch(() => ({}));
  if (!safeEqual(String(password || ""), pw)) {
    await new Promise((r) => setTimeout(r, 600)); // 무차별 대입 완화
    return NextResponse.json({ error: "비밀번호가 맞지 않습니다" }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, await sessionToken(pw), {
    httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30 });
  return res;
}
