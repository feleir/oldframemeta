"use client";
/**
 * Opens any enclosing <details> ancestor when the URL hash points to it or a descendant (e.g.
 * /archetypes/burn#matchups-h from /matchups, or /cards/lightning-bolt#with-h), both on initial
 * load and on hashchange / repeated same-hash anchor clicks, then scrolls the target into view.
 */
import { useEffect } from "react";

function openHashTarget(hash: string) {
  if (!hash || hash.length < 2) return;
  let id: string;
  try {
    id = decodeURIComponent(hash.slice(1));
  } catch {
    return;
  }
  const target = document.getElementById(id);
  if (!target) return;
  let opened = false;
  let node: HTMLElement | null = target;
  while (node) {
    if (node instanceof HTMLDetailsElement && !node.open) {
      node.open = true;
      opened = true;
    }
    node = node.parentElement;
  }
  if (opened) {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    requestAnimationFrame(() => {
      target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    });
  }
}

export default function FoldHashOpener() {
  useEffect(() => {
    openHashTarget(window.location.hash);
    const onHash = () => openHashTarget(window.location.hash);
    // Also handle clicking an in-page #hash link when location.hash already matches (user closed the fold and clicked again).
    const onClick = (e: MouseEvent) => {
      const link = (e.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href^="#"]');
      if (!link) return;
      const href = link.getAttribute("href");
      if (href && href === window.location.hash) openHashTarget(href);
    };
    window.addEventListener("hashchange", onHash);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("click", onClick);
    };
  }, []);
  return null;
}
