"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

// A thin bar at the top of the page while the next page loads: in-app link clicks, GET form
// submits, and router navigations that call startNavProgress() (filter dropdowns, restored
// preferences). It finishes when the URL changes, or gives up after a while.
const EVENT = "nav-progress-start";
const GIVE_UP_MS = 15_000;

export function startNavProgress() {
  window.dispatchEvent(new Event(EVENT));
}

function isInternalNavigation(e: MouseEvent): boolean {
  // Runs in the capture phase: next/link calls preventDefault() on the clicks it handles itself.
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  const a = (e.target as Element | null)?.closest?.("a");
  if (!a || !a.href || (a.target && a.target !== "_self") || a.hasAttribute("download")) return false;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin) return false;
  return url.pathname !== location.pathname || url.search !== location.search; // not a same-page #hash link
}

export default function NavProgress() {
  const key = `${usePathname()}?${useSearchParams()}`;
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  const [lastKey, setLastKey] = useState(key);
  // The URL changed: the new page is here (state adjusted during render, no effect needed).
  if (key !== lastKey) {
    setLastKey(key);
    if (state === "loading") setState("done");
  }

  useEffect(() => {
    const start = () => setState("loading");
    const onClick = (e: MouseEvent) => isInternalNavigation(e) && start();
    const onSubmit = (e: SubmitEvent) => (e.target as HTMLFormElement).method.toLowerCase() === "get" && start();
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    window.addEventListener(EVENT, start);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
      window.removeEventListener(EVENT, start);
    };
  }, []);

  useEffect(() => {
    if (state === "idle") return;
    const t = setTimeout(() => setState("idle"), state === "done" ? 400 : GIVE_UP_MS);
    return () => clearTimeout(t);
  }, [state]);

  return (
    <div
      className={`pointer-events-none fixed inset-x-0 top-0 z-50 h-[3px] transition-opacity duration-300 ${state === "idle" ? "opacity-0" : "opacity-100"}`}
    >
      <div
        aria-hidden="true"
        className="h-full bg-ink-2"
        style={{
          width: state === "idle" ? "0%" : state === "loading" ? "85%" : "100%",
          transition: state === "loading" ? "width 8s cubic-bezier(.1,.7,.3,1)" : state === "done" ? "width 200ms ease-out" : "none",
        }}
      />
      <span role="status" aria-live="polite" className="sr-only">
        {state === "loading" ? "Loading…" : ""}
      </span>
    </div>
  );
}
