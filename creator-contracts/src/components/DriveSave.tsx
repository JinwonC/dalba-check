"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { uploadSignedToDrive } from "@/app/(app)/deals/actions";
import { useT } from "@/components/Lang";

/** Puts the confirmed invoice PDF in a Drive folder and fills that folder link into the transfer request. */
export default function DriveSave({ dealId }: { dealId: string }) {
  const t = useT();
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const save = () => {
    setMsg(null);
    start(async () => {
      const res = await uploadSignedToDrive(dealId);
      if ("error" in res) return setMsg({ ok: false, text: res.error });
      setMsg({ ok: true, text: t("Saved to Google Drive.") });
      router.refresh();
    });
  };
  return (
    <>
      <button type="button" className="btn" onClick={save} disabled={busy}>
        {busy ? t("Saving to Drive…") : t("Save to Google Drive")}
      </button>
      {msg && <span className={msg.ok ? "small" : "small late"}>{msg.text}</span>}
    </>
  );
}
