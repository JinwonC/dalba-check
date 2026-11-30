"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ContractDoc, InvoiceDoc } from "@/components/Document";
import { EMPTY_BILLING, TOLD_MANAGER, US_REQUIRED, isLive, isUS, money, totalVideos, type Billing, type Clause, type Fields } from "@/lib/template";
import { requestChanges, signDeal } from "./actions";

const BANK_FIELDS: { key: keyof Billing; label: string; hint?: string; required?: boolean; wide?: boolean; digits?: boolean }[] = [
  { key: "beneficiaryName", label: "Beneficiary name", hint: "Must match the legal name on the bank account", required: true, wide: true },
  { key: "beneficiaryAddress", label: "Beneficiary address", required: true, wide: true },
  { key: "bankName", label: "Bank name", required: true },
  { key: "accountNumber", label: "Bank account number", required: true, digits: true },
  { key: "routingNumber", label: "Routing number (ABA)", hint: "US accounts: 9 digits", digits: true },
  { key: "swift", label: "SWIFT / BIC code" },
  { key: "iban", label: "IBAN", hint: "UK and EU accounts" },
  { key: "branchCode", label: "Bank branch / sort code" },
  { key: "bankAddress", label: "Bank address", wide: true },
];

/** Routing number and SWIFT code are required in the US, but a creator may not have one: they tell their manager and say so here. */
const CAN_TELL_MANAGER: (keyof Billing)[] = ["routingNumber", "swift"];

export default function SignFlow({ token, fields, clauses, manager, campaign }: { token: string; fields: Fields; clauses: Clause[]; manager: string; campaign?: string }) {
  const router = useRouter();
  const [billing, setBilling] = useState<Billing>(EMPTY_BILLING);
  const [name, setName] = useState("");
  const [title, setTitle] = useState("Content Creator");
  const [email, setEmail] = useState(fields.creatorEmail || "");
  // Bank fields where the creator opened "I don't have this".
  const [unsure, setUnsure] = useState<string[]>([]);
  const [changeError, setChangeError] = useState<string | null>(null);
  const us = isUS(fields);
  const needs = (k: keyof Billing, base?: boolean) => !!base || (us && US_REQUIRED.includes(k));
  const [signature, setSignature] = useState("");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  // Invoice only: no agreement to review, so the steps start at the payment details.
  const inv = fields.invoiceOnly === true;
  const step = (n: number) => (inv ? n - 1 : n);

  const sign = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await signDeal(token, billing, { signature, name, title, consent, email });
      if ("error" in res) setError(res.error);
      else {
        router.refresh();
        window.scrollTo({ top: 0 });
      }
    });
  };

  const sendChanges = () => {
    setChangeError(null);
    start(async () => {
      const res = await requestChanges(token, message);
      if ("error" in res) setChangeError(res.error);
      else {
        setChanging(false);
        setMessage("");
        router.refresh();
        window.scrollTo({ top: 0 });
      }
    });
  };

  // Shown at the top and again after the agreement, so it is never far away.
  const changesBox = (
    <div className="card changes">
            {changing ? (
              <>
                <label className="field">
                  <span>What should be changed?</span>
                  <textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="e.g. The fee we agreed on was $350." />
                </label>
                {changeError && <p className="alert alert-warn">{changeError}</p>}
                <div className="row">
                  <button type="button" className="btn btn-primary" disabled={pending} onClick={sendChanges}>
                    Send to d&apos;Alba
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => setChanging(false)}>
                    Never mind
                  </button>
                </div>
              </>
            ) : (
              <p>
                Something not right?{" "}
                <button type="button" className="linkish" onClick={() => setChanging(true)}>
                  Request changes
                </button>{" "}
                instead of {inv ? "confirming" : "signing"}.
              </p>
            )}
          </div>
  );

  const videos = totalVideos(fields);
  return (
    <form onSubmit={sign}>
      <div className="card dealsum">
        <strong>{inv ? "This invoice" : "This agreement"}</strong>
        <ul>
          {campaign && <li>Campaign: {campaign}</li>}
          {isLive(fields) ? <li>Livestream: {fields.hours || 0} hours</li> : videos > 0 && <li>{videos} video{videos === 1 ? "" : "s"}{fields.product ? ` · ${fields.product}` : ""}</li>}
          <li>Fee: {money(fields.fee, fields.currency)}{fields.commissionPct > 0 ? ` + ${fields.commissionPct}% commission` : ""}</li>
          <li>Your d&apos;Alba manager: {manager}</li>
        </ul>
      </div>
      {!changing && (
        <p className="small" style={{ margin: "0 0 14px" }}>
          Something not right?{" "}
          <button type="button" className="linkish" onClick={() => setChanging(true)}>
            Request changes
          </button>{" "}
          instead of {inv ? "confirming" : "signing"}.
        </p>
      )}
      {changing && changesBox}
      {!inv && (
        <>
          <h2 className="stepline">
            <span>1</span> Review the agreement
          </h2>
          <div className="paper-wrap">
            <ContractDoc fields={fields} clauses={clauses} />
          </div>
        </>
      )}

      {!changing && changesBox}

      <h2 className="stepline">
        <span>{step(2)}</span> Your payment details
      </h2>
      <div className="card">
        <p className="hint">
          {us
            ? "We use these to pay you and to fill in your invoice. For US payments we need your bank name, account number, routing number and SWIFT code."
            : "We use these to pay you and to fill in your invoice. Fill in what applies to your bank; leave the rest empty."}
        </p>
        <div className="grid">
          {BANK_FIELDS.map((b) => {
            const required = needs(b.key, b.required);
            const told = billing[b.key] === TOLD_MANAGER;
            const canTell = us && CAN_TELL_MANAGER.includes(b.key);
            return (
              <div key={b.key} className={b.wide ? "field span-2" : "field"}>
                <label className="field">
                  <span>
                    {b.label}
                    {required && " *"}
                  </span>
                  <input
                    value={told ? "" : billing[b.key]}
                    required={required && !told}
                    disabled={told}
                    placeholder={told ? "Told my d'Alba manager" : undefined}
                    inputMode={b.digits ? "numeric" : undefined}
                    autoComplete="off"
                    onChange={(e) => setBilling((p) => ({ ...p, [b.key]: e.target.value }))}
                  />
                  {b.hint && <small>{b.hint}</small>}
                </label>
                {canTell && !unsure.includes(b.key) && !told && (
                  <button type="button" className="linkish small" style={{ justifySelf: "start" }} onClick={() => setUnsure((u) => [...u, b.key])}>
                    I don&apos;t have this, or I&apos;m not sure
                  </button>
                )}
                {canTell && (unsure.includes(b.key) || told) && (
                  <div className="tellbox">
                    <p className="small">
                      Please message your d&apos;Alba manager ({manager}) and tell them you do not have a {b.label.replace(/ \(.*\)/, "")}. They will sort it out with you. When you have told them, tick the box to continue.
                    </p>
                    <label className="check">
                      <input type="checkbox" checked={told} onChange={(e) => setBilling((p) => ({ ...p, [b.key]: e.target.checked ? TOLD_MANAGER : "" }))} />
                      <span>I have told my manager</span>
                    </label>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <h2 className="stepline">
        <span>{step(3)}</span> Check your invoice
      </h2>
      <p className="hint">
        {inv ? "We prepared this invoice for you from the details above. You do not need to send your own." : "We prepared this invoice for you from the agreement and the details above. It counts as the invoice the agreement asks for, so you do not need to send your own."}
      </p>
      <div className="paper-wrap">
        <InvoiceDoc fields={fields} billing={billing} />
      </div>

      <h2 className="stepline">
        <span>{step(4)}</span> {inv ? "Confirm" : "Sign"}
      </h2>
      <div className="card">
        <div className="grid">
          <label className="field">
            <span>Full legal name *</span>
            <input value={name} required onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </label>
          <label className="field">
            <span>Title</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="field span-2">
            <span>Email *</span>
            <input type="email" value={email} required onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email" />
            <small>We email you here when there is feedback on a draft, when a draft is approved, and when payment is sent.</small>
          </label>
          <label className="field span-2">
            <span>{inv ? "Type your name to confirm *" : "Type your name to sign *"}</span>
            <input className="sig-input" value={signature} required onChange={(e) => setSignature(e.target.value)} placeholder="Your signature" autoComplete="off" />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
          <span>
            {inv
              ? "I confirm the invoice and payment details above are correct, and I agree that typing my name is my legal electronic signature."
              : "I have read and agree to this agreement, I confirm the invoice and payment details above are correct, and I agree that typing my name is my legal electronic signature."}
          </span>
        </label>
        {error && <p className="alert alert-warn">{error}</p>}
        <button className="btn btn-primary btn-lg btn-block" disabled={pending}>
          {pending ? (inv ? "Sending…" : "Signing…") : inv ? "Confirm invoice" : "Sign agreement and confirm invoice"}
        </button>
      </div>
    </form>
  );
}
