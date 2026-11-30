"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setCampaign } from "@/app/(app)/deals/actions";
import { useT } from "@/components/Lang";

/** Shows the deal's campaign and lets a manager set, change or clear it at any stage. */
export default function CampaignEdit({ dealId, campaign, campaigns }: { dealId: string; campaign: string; campaigns: string[] }) {
  const t = useT();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(campaign);
  const [busy, start] = useTransition();
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      await setCampaign([dealId], value);
      setEditing(false);
      router.refresh();
    });
  };
  if (!editing) {
    return (
      <span className="campaign-line">
        {campaign ? <span className="camp-tag">{campaign}</span> : <span className="muted small">{t("No campaign")}</span>}{" "}
        <button type="button" className="linkish small" onClick={() => setEditing(true)}>
          {campaign ? t("change") : t("Set campaign")}
        </button>
      </span>
    );
  }
  return (
    <form className="campaign-edit" onSubmit={save}>
      <input value={value} onChange={(e) => setValue(e.target.value)} list="campaign-names" placeholder={t("Campaign name (empty for none)")} aria-label={t("Campaign")} maxLength={60} autoFocus />
      <datalist id="campaign-names">
        {campaigns.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <button className="btn btn-sm btn-primary" disabled={busy}>
        {busy ? t("Saving…") : t("Save")}
      </button>
      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(false)}>
        {t("Cancel")}
      </button>
    </form>
  );
}
