"use client";

/**
 * Whether a media query matches, kept in step with the window: `const wide = useMedia("(min-width: 768px)")`.
 * False on the server and during hydration (useSyncExternalStore's server snapshot), then the real answer.
 * Why: the builder's sideboard is a fold on phones and an open column beside the main deck from 768 px, which
 * CSS alone cannot do to a <details>.
 */
import { useCallback, useSyncExternalStore } from "react";

export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (cb: () => void) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}
