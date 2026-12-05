"use client";

import { useSyncExternalStore } from "react";
import { writeText } from "@/lib/storage";

// The theme lives in <html data-theme="light|dark"> (set before first paint by THEME_SCRIPT in
// app/layout.tsx) and in localStorage "theme". Without a stored choice the system setting applies.

const MQ = "(prefers-color-scheme: dark)";

/** Inline script for <head>: applies the stored theme before the first paint. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

function subscribe(cb: () => void) {
  const mq = window.matchMedia(MQ);
  mq.addEventListener("change", cb);
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => {
    mq.removeEventListener("change", cb);
    mo.disconnect();
  };
}

/** True when the page is dark (manual choice, else system). */
export function isDarkNow(): boolean {
  const t = document.documentElement.dataset.theme;
  if (t === "dark") return true;
  if (t === "light") return false;
  return window.matchMedia(MQ).matches;
}

export function useThemeDark(): boolean {
  return useSyncExternalStore(subscribe, isDarkNow, () => false);
}

export default function ThemeToggle() {
  const dark = useThemeDark();
  const toggle = () => {
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    writeText("theme", next); // storage blocked: the choice lasts for this page only
  };
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
      title={dark ? "Light theme" : "Dark theme"}
      className="grid h-11 w-10 shrink-0 place-items-center rounded-[4px] border border-control bg-surface text-ink hover:bg-sunken min-[360px]:w-11 md:h-9 md:w-9"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" />
      </svg>
    </button>
  );
}
