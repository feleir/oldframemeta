"use client";

import { useEffect } from "react";

/**
 * Registers the service worker (public/sw.js: the table view and saved decks offline, visited deck pages kept),
 * production builds only, once the page has loaded. An updated worker waits until the tab that loaded it asks it
 * to take over (it does so only when that is the one tab open: public/sw.js "message").
 *
 * It also tells the worker this browser's cookies (the format, currency and CE choices it reads from them) on load,
 * when the tab comes back into view (a choice made in another tab) and on a cookie change where the browser reports
 * one: a worker without cookieStore cannot read them, and needs them to know which kept deck page it may show.
 */
export default function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    const tell = () => {
      navigator.serviceWorker.ready.then((reg) => reg.active?.postMessage({ type: "choices", cookie: document.cookie })).catch(() => null);
    };
    const onVisible = () => document.visibilityState === "visible" && tell();
    document.addEventListener("visibilitychange", onVisible);
    const store = (window as { cookieStore?: EventTarget }).cookieStore;
    store?.addEventListener("change", tell);
    tell();
    const askToTakeOver = (w: ServiceWorker | null) => {
      if (w && navigator.serviceWorker.controller) w.postMessage({ type: "skip-waiting" });
    };
    const register = () => {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .then((reg) => {
          askToTakeOver(reg.waiting);
          reg.addEventListener("updatefound", () => {
            const w = reg.installing;
            w?.addEventListener("statechange", () => w.state === "installed" && askToTakeOver(w));
          });
        })
        .catch(() => null); // no worker: the site works as before, online only
    };
    if (document.readyState !== "complete") window.addEventListener("load", register, { once: true });
    else register();
    return () => {
      window.removeEventListener("load", register);
      document.removeEventListener("visibilitychange", onVisible);
      store?.removeEventListener("change", tell);
    };
  }, []);
  return null;
}
