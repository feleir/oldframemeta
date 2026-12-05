"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { startNavProgress } from "@/components/site/NavProgress";

/**
 * GET form that navigates as soon as any control changes (no Apply button). Without JS it is a
 * plain form: put a <noscript> submit button inside. Empty values are dropped from the URL; repeated names are kept (k=a&k=b).
 */
export default function AutoSubmitForm({ action, className, children }: { action: string; className?: string; children: ReactNode }) {
  const router = useRouter();
  const go = (form: HTMLFormElement) => {
    const p = new URLSearchParams();
    for (const [k, v] of new FormData(form)) if (typeof v === "string" && v !== "") p.append(k, v);
    const qs = p.toString();
    startNavProgress();
    router.push(qs ? `${action}?${qs}` : action, { scroll: false });
  };
  return (
    <form
      method="get"
      action={action}
      className={className}
      onChange={(e) => go(e.currentTarget)}
      onSubmit={(e) => {
        e.preventDefault();
        go(e.currentTarget);
      }}
    >
      {children}
    </form>
  );
}
