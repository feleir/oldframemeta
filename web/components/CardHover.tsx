"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import CardSheet, { noHover, type SheetCard } from "@/components/CardSheet";

const W = 244;
const H = 340;

/**
 * Card image preview. Mouse: the image follows the pointer. Keyboard: focusing the link shows the
 * image next to it (Esc hides it). Touch screens (no hover): tapping opens a bottom sheet with the
 * image and a link to the card's page instead of navigating straight away.
 *
 * The floating image is rendered into <body> (a portal): inside a sticky table cell (the list over
 * time's card column, `sticky z-10`) its z-index would only count within that cell's stacking
 * context, and the sticky cells of the rows below would paint over it.
 */
export default function CardHover({
  image,
  alt,
  children,
}: {
  image: string | null;
  alt: string;
  children: ReactNode;
}) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [sheet, setSheet] = useState<SheetCard | null>(null);

  useEffect(() => {
    if (!pos) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPos(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pos]);

  if (!image) return <>{children}</>;
  let left = 0;
  let top = 0;
  if (pos) {
    left = pos.x + 18 + W > window.innerWidth ? pos.x - W - 18 : pos.x + 18;
    top = Math.min(Math.max(8, pos.y - H / 2), window.innerHeight - H - 8);
  }
  return (
    <span
      className="contents"
      onPointerMove={(e) =>
        e.pointerType === "mouse" && setPos({ x: e.clientX, y: e.clientY })
      }
      onPointerLeave={() => setPos(null)}
      onFocus={(e) => {
        if (noHover()) return;
        const r = (e.target as HTMLElement).getBoundingClientRect();
        setPos({ x: r.right, y: r.top + r.height / 2 });
      }}
      onBlur={() => setPos(null)}
      onClickCapture={(e) => {
        // Clicks inside the sheet itself (its links and buttons) behave normally.
        if (!noHover() || (e.target as HTMLElement).closest("dialog")) return;
        const a = (e.target as HTMLElement).closest("a");
        e.preventDefault();
        setPos(null);
        setSheet({ name: alt, image, href: a?.getAttribute("href") ?? null });
      }}
    >
      {children}
      {pos &&
        createPortal(
          <img
            src={image}
            alt=""
            aria-hidden
            width={W}
            height={H}
            className="pointer-events-none fixed z-50 rounded-[4.75%/3.5%] shadow-2xl"
            style={{ left, top, width: W, height: H }}
          />,
          document.body,
        )}
      {sheet && <CardSheet card={sheet} onClose={() => setSheet(null)} />}
    </span>
  );
}
