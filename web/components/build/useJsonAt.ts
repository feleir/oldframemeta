"use client";
// Cacheable JSON at a URL (the build API: lib/build-api.ts), refetched when the URL changes. The answer
// is kept with the URL it answers, so a new URL shows "loading" until its own answer comes, never the
// previous one; the request in flight is aborted when the URL changes or the component goes.
//
//   const { data, state } = useJsonAt<ArchData>(url, onData);   // url null: idle, nothing fetched
//
// `onData` runs with each answer, after it is stored; pass a stable function (useCallback): a new one
// refetches, as an effect dependency would.
import { useEffect, useState } from "react";

export type JsonState = "idle" | "loading" | "error";

export function useJsonAt<T>(url: string | null, onData?: (data: T) => void): { data: T | null; state: JsonState } {
  const [answer, setAnswer] = useState<{ url: string; data: T | null } | null>(null);
  useEffect(() => {
    if (!url) return;
    const ac = new AbortController();
    fetch(url, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: T) => {
        setAnswer({ url, data: d });
        onData?.(d);
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError") setAnswer({ url, data: null });
      });
    return () => ac.abort();
  }, [url, onData]);
  const data = url && answer?.url === url ? answer.data : null;
  const state: JsonState = !url ? "idle" : answer?.url !== url ? "loading" : answer.data ? "idle" : "error";
  return { data, state };
}
