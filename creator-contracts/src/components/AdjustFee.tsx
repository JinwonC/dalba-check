"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { adjustFee } from "@/app/(app)/deals/actions";
import { useT } from "@/components/Lang";

type Props = { dealId: string; signed: string; current: string; currency: string; amount: number | null; reason: string; onSheet: boolean };

/**
 * Change the amount to pay after signing, for example when fewer videos were delivered. The signed
 * agreement is not changed; the invoice, the transfer request and the lists use the new amount.
 */
export default function AdjustFee({ dealId, signed, current, currency, amount, reason: saved, onSheet }: Props) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(amount === null ? "" : String(amount));
  const [reason, setReason] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const run = (clear: boolean) => {
    setError(null);
    start(async () => {
      const res = await adjustFee(dealId, clear ? null : Number(value), reason);
      if (res && "error" in res) return setError(res.error);
      setOpen(false);
      router.refresh();
    });
  };
  return (
    <div className="adjust">
      <p className="adjust-line">
        <span className="vlabel">{t("Amount to pay")}</span> <strong>{current}</strong>
        {amount !== null && (
          <span className="muted small">
            {" "}
            · {t("adjusted from the signed {amount}", { amount: signed })}
            {saved ? ` · ${saved}` : ""}
          </span>
        )}{" "}
        {!open && (
          <button type="button" className="linkish small" onClick={() => setOpen(true)}>
            {amount === null ? t("Adjust the amount") : t("Change")}
          </button>
        )}
      </p>
      {open && (
        <form
          className="adjust-form"
          onSubmit={(e) => {
            e.preventDefault();
            run(false);
          }}
        >
          <label className="field">
            <span>{t("New amount to pay ({currency})", { currency })}</span>
            <input type="number" min={0} step="0.01" value={value} onChange={(e) => setValue(e.target.value)} required autoFocus />
          </label>
          <label className="field">
            <span>{t("Reason (shown on the invoice, in English)")}</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. 8 of 10 videos delivered" maxLength={200} required />
          </label>
          <p className="small muted" style={{ margin: 0 }}>
            {t("The signed agreement stays as it is. The invoice shows the signed amount, this adjustment and the new total; the creator sees it on their page and gets an email.")}
            {onSheet ? ` ${t("The transfer request already on the sheet is not changed: update that row yourself.")}` : ""}
          </p>
          {error && <p className="alert alert-warn">{error}</p>}
          <div className="row">
            <button className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? t("Saving…") : t("Save the new amount")}
            </button>
            {amount !== null && (
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => run(true)}>
                {t("Back to the signed amount")}
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
              {t("Cancel")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
