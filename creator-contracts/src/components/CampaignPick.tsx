"use client";

import { useState } from "react";
import { useT } from "@/components/Lang";

/**
 * Pick a campaign: tap one of the existing names, or type a new one if it is
 * not there yet. Tapping the chosen one again clears it.
 */
export default function CampaignPick({ value, onChange, campaigns }: { value: string; onChange: (v: string) => void; campaigns: string[] }) {
  const t = useT();
  const known = campaigns.some((c) => c.toLowerCase() === value.trim().toLowerCase());
  const [typing, setTyping] = useState(!!value && !known);
  return (
    <div className="camppick">
      <div className="camppick-row" role="group" aria-label={t("Campaign")}>
        <button type="button" className="camp" aria-pressed={!value} onClick={() => (onChange(""), setTyping(false))}>
          {t("No campaign")}
        </button>
        {campaigns.map((c) => (
          <button key={c} type="button" className="camp" aria-pressed={c === value} onClick={() => (onChange(c === value ? "" : c), setTyping(false))}>
            {c}
          </button>
        ))}
        <button type="button" className="camp camp-new" aria-pressed={typing} onClick={() => (setTyping(true), known && onChange(""))}>
          {t("+ New campaign")}
        </button>
      </div>
      {typing && <input value={known ? "" : value} onChange={(e) => onChange(e.target.value)} placeholder={t("e.g. Vorpirin Multi Balm launch")} aria-label={t("New campaign name")} maxLength={60} autoComplete="off" autoFocus />}
    </div>
  );
}
