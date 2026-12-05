"use client";

import { usePathname } from "next/navigation";
import { useLayoutEffect } from "react";
import type { GameFormat } from "@/lib/formats";
import { FORMAT_COOKIE } from "@/lib/request-mode";

/**
 * Writes the page's format into the address bar when a bare URL would open in another format for
 * someone else: Old School pages always (`?format=oldschool`), Premodern pages when this visitor chose
 * Old School (`?format=premodern`). A copied address then opens in the format it showed, and the
 * next link followed keeps it (lib/request-mode.ts reads the Referer's `?format=`). A layout effect,
 * so the format is in the URL before components/PrefsScope.tsx builds its replacement URL.
 */
export default function FormatInUrl({ format }: { format: GameFormat }) {
  const pathname = usePathname();
  useLayoutEffect(() => {
    const u = new URL(window.location.href);
    const asked = u.searchParams.get("format");
    if (asked === format) return;
    const chosen = new RegExp(`(?:^|;\\s*)${FORMAT_COOKIE}=oldschool(?:;|$)`).test(document.cookie) ? "oldschool" : "premodern";
    if (asked === null && format === "premodern" && chosen === "premodern") return;
    u.searchParams.set("format", format);
    window.history.replaceState(window.history.state, "", `${u.pathname}${u.search}${u.hash}`);
  }, [pathname, format]);
  return null;
}
