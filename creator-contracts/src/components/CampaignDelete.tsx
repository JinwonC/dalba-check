"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteCampaign } from "@/app/(app)/deals/actions";
import { useT } from "@/components/Lang";

/** Removes a campaign. Its agreements stay, with no campaign. */
export default function CampaignDelete({ name, count }: { name: string; count: number }) {
  const t = useT();
  const router = useRouter();
  const [busy, start] = useTransition();
  const run = () => {
    if (!window.confirm(t("Delete the campaign “{name}”? Its {n} agreement(s) are kept and become “no campaign”.", { name, n: count }))) return;
    start(async () => {
      await deleteCampaign(name);
      router.push("/");
      router.refresh();
    });
  };
  return (
    <button type="button" className="linkish small" onClick={run} disabled={busy}>
      {busy ? t("Working…") : t("Delete this campaign")}
    </button>
  );
}
