"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/components/Lang";

/** Button that runs a server action, optionally after a confirm prompt. */
export default function ConfirmButton({
  action,
  confirm,
  className,
  children,
}: {
  action: () => Promise<void>;
  confirm?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const t = useT();
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button
      type="button"
      className={className ?? "btn"}
      disabled={pending}
      onClick={() => {
        if (confirm && !window.confirm(confirm)) return;
        start(async () => {
          try {
            await action();
          } catch (e) {
            // A redirect is how some actions finish; let it through.
            if (e && typeof e === "object" && "digest" in e && String((e as { digest?: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
            window.alert(t("This step could not be done. The page was out of date (someone else, or the creator, changed this agreement), so it has been refreshed. Please check and try again."));
            router.refresh();
          }
        });
      }}
    >
      {pending ? t("Working…") : children}
    </button>
  );
}
