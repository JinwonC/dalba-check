"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { setCampaign } from "@/app/(app)/deals/actions";
import { useT } from "@/components/Lang";
import CampaignPick from "@/components/CampaignPick";

/** Header checkbox that ticks every row in the same form. */
export function SelectAll() {
  const t = useT();
  return (
    <input
      type="checkbox"
      aria-label={t("Select all")}
      onChange={(e) => {
        // Ticks the rows of this table only, so one stage can be selected at a time.
        const checked = e.currentTarget.checked;
        e.currentTarget.closest("table")?.querySelectorAll<HTMLInputElement>('input[name="ids"]').forEach((box) => (box.checked = checked));
        e.currentTarget.form?.dispatchEvent(new Event("change", { bubbles: true }));
      }}
    />
  );
}

/** Bar that appears when rows are ticked; confirms before submitting the surrounding form. */
export function DeleteSelected({ campaigns = [] }: { campaigns?: string[] }) {
  const t = useT();
  const router = useRouter();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<{ id: string; handle: string; signed: boolean; mine: boolean }[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const read = () =>
      setPicked(
        [...form.querySelectorAll<HTMLInputElement>('input[name="ids"]:checked')].map((b) => ({ id: b.value, handle: b.dataset.handle || "", signed: b.dataset.signed === "1", mine: b.dataset.mine === "1" })),
      );
    form.addEventListener("change", read);
    read();
    return () => form.removeEventListener("change", read);
  }, []);

  const submit = () => {
    const form = ref.current?.closest("form");
    if (!form || !picked.length) return;
    // Only your own agreements can be deleted; the rest stay.
    const own = picked.filter((p) => p.mine);
    const others = picked.length - own.length;
    if (!own.length) return void window.alert(t("These agreements belong to other managers, so they cannot be deleted here."));
    const names = own.map((p) => `@${p.handle}`).join(", ");
    const signed = own.filter((p) => p.signed).length;
    const lines = [t("Delete {n} agreement(s) permanently?", { n: own.length }), names];
    if (others) lines.push(t("{n} selected agreement(s) belong to other managers and will not be deleted.", { n: others }));
    if (signed) lines.push(t("{n} of them are signed. Download the signed PDFs first if you need a record.", { n: signed }));
    lines.push(t("This cannot be undone."));
    if (!window.confirm(lines.join("\n\n"))) return;
    setBusy(true);
    form.requestSubmit();
  };

  // One stamp or transfer request covering every ticked agreement.
  const together = (kind: "stamp" | "payment") => {
    window.location.href = `/batch?kind=${kind}&ids=${picked.map((p) => encodeURIComponent(p.id)).join(",")}`;
  };

  // Put every ticked agreement in one campaign (an empty name takes them out).
  const assign = async () => {
    setBusy(true);
    await setCampaign(picked.map((p) => p.id), name);
    setBusy(false);
    setNaming(false);
    setName("");
    ref.current?.closest("form")?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((b) => (b.checked = false));
    setPicked([]);
    router.refresh();
  };

  if (naming) {
    return (
      <div ref={ref} className="bulkbar on bulk-camp">
        <span>{t("Campaign for {n} agreement(s)", { n: picked.length })}</span>
        <CampaignPick value={name} onChange={setName} campaigns={campaigns} />
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={assign}>
          {busy ? t("Saving…") : t("Save")}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setNaming(false)}>
          {t("Cancel")}
        </button>
      </div>
    );
  }

  return (
    <div ref={ref} className={picked.length ? "bulkbar on" : "bulkbar"}>
      <span>{picked.length ? t("{n} selected", { n: picked.length }) : t("Tick agreements to request or delete several at once.")}</span>
      <button type="button" className="btn btn-sm" disabled={!picked.length || busy} onClick={() => setNaming(true)}>
        {t("Set campaign")}
      </button>
      <button type="button" className="btn btn-sm" disabled={picked.length < 2 || busy} onClick={() => together("stamp")}>
        {t("Stamp request together")}
      </button>
      <button type="button" className="btn btn-sm" disabled={picked.length < 2 || busy} onClick={() => together("payment")}>
        {t("Transfer request together")}
      </button>
      <button type="button" className="btn btn-sm btn-delete" disabled={!picked.length || busy} onClick={submit}>
        {busy ? t("Working…") : t("Delete selected")}
      </button>
    </div>
  );
}
