"use client";

import { useEffect, useState } from "react";
import type { GameFormat } from "@/lib/formats";
import { COOKIE_MAX_AGE, FORMAT_COOKIE } from "@/lib/request-mode";

const SEEN_KEY = "ofm:format-seen"; // "oldschool": this browser opened an Old School page from a link, with no choice made
const DISMISSED_KEY = "ofm:format-offer-dismissed";

const hasChoice = () => new RegExp(`(?:^|;\\s*)${FORMAT_COOKIE}=`).test(document.cookie);
const read = (k: string) => {
  try {
    return window.localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v === null) window.localStorage.removeItem(k);
    else window.localStorage.setItem(k, v);
  } catch {
    // Storage blocked (a private window): the offer is only a convenience.
  }
};

/**
 * "You were looking at Old School: stay in Old School?" Following a `?format=oldschool` link never changes the
 * remembered format (lib/request-mode.ts: one link once made every bare link open in Old School), so a visitor
 * who came in through an Old School link and later types the bare address lands in Premodern. When this browser
 * has no format choice yet, an Old School page notes that it was seen; the next Premodern page offers to keep Old
 * School, once. Yes writes the `fmt` cookie, as the header's format switch does (components/site/FormatSwitch.tsx).
 */
export default function FormatOffer({ format }: { format: GameFormat }) {
  const [offer, setOffer] = useState(false);
  useEffect(() => {
    // After hydration only (cookies and storage are the browser's), as components/site/FiltersRemoved.tsx reads its marker.
    const decide = () => {
      if (hasChoice()) return write(SEEN_KEY, null);
      if (format === "oldschool") return write(SEEN_KEY, "oldschool");
      setOffer(read(SEEN_KEY) === "oldschool" && read(DISMISSED_KEY) === null);
    };
    decide();
  }, [format]);
  if (!offer) return null;
  const decline = () => {
    write(DISMISSED_KEY, "1");
    setOffer(false);
  };
  const stay = () => {
    document.cookie = `${FORMAT_COOKIE}=oldschool; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax`;
    write(SEEN_KEY, null);
    const u = new URL(window.location.href);
    u.searchParams.set("format", "oldschool");
    // A full load, as the format switch does: the header, menu and footer depend on the format.
    window.location.assign(u.href);
  };
  return (
    <p role="status" className="mb-5 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-md border border-line bg-sunken px-3 py-2 text-[14px] text-ink-2">
      <span>You were looking at Old School last time. This page is Premodern.</span>
      <button type="button" className="link" onClick={stay}>
        Stay in Old School
      </button>
      <button type="button" className="link ml-auto text-[13px] text-muted" onClick={decline}>
        Premodern is fine
      </button>
    </p>
  );
}
