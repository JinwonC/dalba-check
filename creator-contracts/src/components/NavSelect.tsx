"use client";

import { useRouter } from "next/navigation";

/** A dropdown that goes to a page as soon as a choice is made (campaign, sort order). */
export default function NavSelect({ label, value, options }: { label: string; value: string; options: { value: string; label: string; href: string }[] }) {
  const router = useRouter();
  return (
    <label className="navselect">
      <span>{label}</span>
      <select value={value} onChange={(e) => router.push(options.find((o) => o.value === e.target.value)?.href ?? "/")}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
