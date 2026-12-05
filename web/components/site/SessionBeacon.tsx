"use client";

import { useEffect } from "react";

const STORAGE_KEY = "ofm:s";
const REFRESH_MS = 4 * 3600_000;

/**
 * Refreshes the short-lived HttpOnly browser session cookie (POST /api/session, lib/browser-token.ts)
 * once per tab session every four hours. Proves the visitor ran the site's JS without storing any PII.
 */
export default function SessionBeacon() {
  useEffect(() => {
    const now = Date.now();
    try {
      const ts = Number(sessionStorage.getItem(STORAGE_KEY));
      if (Number.isFinite(ts) && ts > 0 && now - ts >= 0 && now - ts < REFRESH_MS) return;
    } catch {
      // Storage blocked (private browsing): still ask for the HttpOnly cookie.
    }
    fetch("/api/session", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: "{}",
    })
      .then((res) => {
        if (!res.ok) return;
        try {
          sessionStorage.setItem(STORAGE_KEY, String(Date.now()));
        } catch {
          // Storage blocked (private browsing): ignore.
        }
      })
      .catch(() => null);
  }, []);
  return null;
}
