"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * Keeps the screen on while `on` and the page is shown (the Screen Wake Lock API). The browser drops the lock when
 * the page is hidden; it is asked for again when the page comes back. Status: "unsupported" (no API, or not a secure
 * page), "off", "on", or "refused" (the browser said no: battery saver, a permissions policy).
 */
export type WakeStatus = "unsupported" | "off" | "on" | "refused";

interface Sentinel {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: "release", cb: () => void) => void;
}
type WakeNavigator = Navigator & { wakeLock?: { request: (type: "screen") => Promise<Sentinel> } };

export const wakeSupported = () => typeof navigator !== "undefined" && !!(navigator as WakeNavigator).wakeLock && window.isSecureContext !== false;
const noSubscribe = () => () => {};

export function useWakeLock(on: boolean): WakeStatus {
  const supported = useSyncExternalStore(noSubscribe, wakeSupported, () => null); // null: not known on the server
  const [got, setGot] = useState<"on" | "refused" | null>(null);
  useEffect(() => {
    if (!supported || !on) return;
    let lock: Sentinel | null = null;
    let gone = false;
    const take = async () => {
      if (document.visibilityState !== "visible" || (lock && !lock.released)) return;
      try {
        const l = await (navigator as WakeNavigator).wakeLock!.request("screen");
        if (gone) {
          void l.release();
          return;
        }
        lock = l;
        setGot("on");
        // Dropped by the browser (page hidden, battery low): taken again when the page is shown.
        l.addEventListener("release", () => {
          if (!gone) setGot(document.visibilityState === "visible" ? "refused" : null);
        });
      } catch {
        if (!gone) setGot("refused");
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void take();
      else if (lock && !lock.released) void lock.release().catch(() => null); // released on hide
    };
    void take();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", onVisible);
      if (lock && !lock.released) void lock.release().catch(() => null);
      setGot(null);
    };
  }, [supported, on]);
  if (supported === null) return "off";
  if (!supported) return "unsupported";
  return on ? (got ?? "off") : "off";
}
