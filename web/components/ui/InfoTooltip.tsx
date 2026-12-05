"use client";

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { InfoMark } from "./Glyph";

/**
 * Info button (a drawn "ⓘ", components/ui/Glyph.tsx) that shows a short explanation on click/tap (Enter or Space from
 * the keyboard) or mouse hover. Not on focus: tabbing through a filter bar would open every one of them unasked.
 *   <InfoTooltip label="About conversion">Share of top-8 slots ÷ share of the field…</InfoTooltip>
 * `label` is the button's accessible name. `align="start"` opens the explanation to the right of the button (next to
 * a page title, at the left of the page; the default opens it to the left), `wide` makes it 20 rem instead of 16.
 *
 * A disclosure, not a role=tooltip: the explanation may hold a link ("Compare regions"), so it stays open while focus
 * is inside it (Tab from the button goes on into it) and closes when focus leaves, on Esc (focus back on the button)
 * or a click outside. The button looks 24 px but takes taps over 44 px (a transparent ::before).
 *
 * The panel uses the native Popover API (`popover="auto"`) so it enters the top layer and is never clipped by a
 * scrolling table wrapper (`TableScroll`), paired with CSS Anchor Positioning (`globals.css .info-popover`) and a
 * lightweight `getBoundingClientRect()` viewport-clamped fallback when `position-area` is unsupported.
 */
function supportsAnchorArea(): boolean {
  return typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("position-area: block-end");
}

export default function InfoTooltip({
  label,
  align = "end",
  wide = false,
  children,
}: {
  label: string;
  align?: "start" | "end";
  wide?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const anchorName = `--info-${id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const ref = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLSpanElement>(null);
  const pinned = useRef(false); // opened by a click: a second click closes it
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearLeave = useCallback(() => {
    if (leaveTimer.current !== null) {
      clearTimeout(leaveTimer.current);
      leaveTimer.current = null;
    }
  }, []);

  /** Viewport-clamped positioning for browsers without CSS Anchor Positioning (`position-area`). */
  const placeFallback = useCallback(() => {
    const btn = button.current;
    const el = panel.current;
    if (!btn || !el || supportsAnchorArea()) return;
    const r = btn.getBoundingClientRect();
    const pad = 8;
    const gap = 4;
    const w = el.offsetWidth || (wide ? 320 : 256);
    const h = el.offsetHeight || 80;
    const rawLeft = align === "start" ? r.left : r.right - w;
    const left = Math.max(pad, Math.min(rawLeft, window.innerWidth - w - pad));
    const below = r.bottom + gap;
    const above = r.top - h - gap;
    const top = below + h <= window.innerHeight - pad || above < pad ? Math.min(below, Math.max(pad, window.innerHeight - h - pad)) : above;
    el.style.position = "fixed";
    el.style.inset = "auto";
    el.style.margin = "0";
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }, [align, wide]);

  const show = useCallback(() => {
    clearLeave();
    const el = panel.current;
    if (el && typeof el.showPopover === "function") {
      try {
        if (!el.matches(":popover-open")) el.showPopover();
      } catch {
        setOpen(true);
      }
      placeFallback();
    } else {
      setOpen(true);
    }
  }, [clearLeave, placeFallback]);

  const hide = useCallback(() => {
    clearLeave();
    pinned.current = false;
    const el = panel.current;
    if (el && typeof el.hidePopover === "function") {
      try {
        if (el.matches(":popover-open")) el.hidePopover();
      } catch {
        setOpen(false);
      }
    } else {
      setOpen(false);
    }
  }, [clearLeave]);

  // Keep React state in sync with native popover light-dismiss / Escape.
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const onToggle = (e: Event) => {
      const next = (e as ToggleEvent).newState === "open";
      setOpen(next);
      if (next) placeFallback();
      else pinned.current = false;
    };
    el.addEventListener("toggle", onToggle);
    return () => {
      clearLeave();
      el.removeEventListener("toggle", onToggle);
    };
  }, [clearLeave, placeFallback]);

  useEffect(() => {
    if (!open) return;
    placeFallback();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (ref.current?.contains(document.activeElement)) button.current?.focus();
      hide();
    };
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) hide();
    };
    const native = typeof panel.current?.showPopover === "function";
    document.addEventListener("keydown", onKey);
    if (!native) document.addEventListener("click", onOutside);
    const needsJsPlace = !supportsAnchorArea();
    if (needsJsPlace) {
      window.addEventListener("scroll", placeFallback, { passive: true, capture: true });
      window.addEventListener("resize", placeFallback, { passive: true });
    }
    return () => {
      document.removeEventListener("keydown", onKey);
      if (!native) document.removeEventListener("click", onOutside);
      if (needsJsPlace) {
        window.removeEventListener("scroll", placeFallback, true);
        window.removeEventListener("resize", placeFallback);
      }
    };
  }, [open, hide, placeFallback]);

  const focusInside = () => !!ref.current?.contains(document.activeElement);
  const triggerStyle = { anchorName } as unknown as CSSProperties;
  const panelStyle = { positionAnchor: anchorName } as unknown as CSSProperties;

  return (
    <span
      ref={ref}
      className="relative inline-block align-middle normal-case tracking-normal"
      onMouseEnter={show}
      onMouseLeave={() => {
        if (pinned.current || focusInside()) return;
        clearLeave();
        leaveTimer.current = setTimeout(() => {
          if (!pinned.current && !focusInside()) hide();
        }, 100);
      }}
      // Close only when focus leaves the button and the explanation together.
      onBlur={(e) => !ref.current?.contains(e.relatedTarget as Node | null) && hide()}
    >
      <button
        ref={button}
        type="button"
        style={triggerStyle}
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        // A click opens it (it may already be open from hover, which comes first); a second click closes it.
        onClick={() => {
          if (pinned.current) {
            hide();
          } else {
            pinned.current = true;
            show();
          }
        }}
        className="relative grid h-6 w-6 place-items-center rounded-full text-[15px] font-normal text-muted before:absolute before:-inset-2.5 before:content-[''] hover:text-ink"
      >
        <InfoMark />
      </button>
      <span
        ref={panel}
        id={id}
        popover="auto"
        data-align={align}
        data-open={open ? "true" : undefined}
        style={panelStyle}
        className={`info-popover z-50 ${wide ? "w-80" : "w-64"} max-w-[min(85vw,calc(100vw-16px))] rounded-[4px] border border-control bg-surface p-3 text-left font-sans text-[13px] font-normal leading-snug whitespace-normal text-ink-2 shadow-lg`}
      >
        {children}
      </span>
    </span>
  );
}
