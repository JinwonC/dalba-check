"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import CopyLink from "@/components/CopyLink";
import { resetHomeLink } from "@/app/(app)/deals/actions";
import { useT } from "@/components/Lang";

/** The creator's single home link, with a way to replace it if it was shared by mistake. */
export default function HomeLink({ url, handle }: { url: string; handle: string }) {
  const t = useT();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [done, setDone] = useState(false);
  const reset = () => {
    if (!window.confirm(t("Make a new home link for @{handle}? The current link stops working and you must send the new one.", { handle }))) return;
    start(async () => {
      await resetHomeLink(handle);
      setDone(true);
      router.refresh();
    });
  };
  return (
    <div className="homelink">
      <CopyLink url={url} />
      <p className="small muted" style={{ margin: "6px 0 0" }}>
        {t("One link per creator. It lists every agreement and invoice with @{handle}, from any manager, so they never need another link.", { handle })}{" "}
        <button type="button" className="linkish" onClick={reset} disabled={busy}>
          {busy ? t("Saving…") : t("Replace this link")}
        </button>
        {done && ` · ${t("New link made. Send it to the creator.")}`}
      </p>
    </div>
  );
}
