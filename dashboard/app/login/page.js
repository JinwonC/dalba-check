"use client";
import { useState } from "react";

export default function Login() {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr("");
    const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: pw }) });
    if (r.ok) { window.location.href = "/review"; return; }
    setErr((await r.json().catch(() => ({}))).error || "로그인 실패");
    setBusy(false);
  }
  return (
    <main className="login">
      <form onSubmit={submit} className="card login-card">
        <h1>d'Alba US · TikTok 영상 성과</h1>
        <p className="muted">팀 공용 비밀번호를 입력하세요.</p>
        <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="비밀번호" autoFocus />
        {err && <p className="error">{err}</p>}
        <button type="submit" disabled={busy || !pw}>{busy ? "확인 중…" : "들어가기"}</button>
      </form>
    </main>
  );
}
