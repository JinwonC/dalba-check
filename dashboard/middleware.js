import { NextResponse } from "next/server";
import { COOKIE, sessionToken, safeEqual } from "./lib/auth";

export async function middleware(req) {
  const { pathname } = req.nextUrl;
  if (pathname === "/login" || pathname === "/api/login") return NextResponse.next();
  const pw = process.env.DASHBOARD_PASSWORD;
  const ok = pw && safeEqual(req.cookies.get(COOKIE)?.value || "", await sessionToken(pw));
  if (ok) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.redirect(new URL("/login", req.url));
}

export const config = { matcher: ["/((?!_next/|favicon.ico).*)"] };
