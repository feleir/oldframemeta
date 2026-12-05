"use client";

import { CopyFeedback, useClipboard } from "@/components/CopyButton";
import { Arrow } from "@/components/ui/Glyph";
import { CARDMARKET_WANTS_URL } from "@/lib/currency";

/**
 * "Buy on Cardmarket" (the deck page, EUR prices): a link that opens Cardmarket's Wants lists in a
 * new tab and, on the same click, copies the list in the Wants import format (lib/currency.ts
 * wantsListText), ready to paste there. Cardmarket takes no list in a link, so the copy is the
 * hand-over. The link opens even when the clipboard is refused; the text then shows below,
 * selected, to copy by hand (useClipboard / CopyFeedback, components/CopyButton.tsx).
 *
 *   <BuyOnCardmarket text={wantsListText(list)} />
 *   <BuyOnCardmarket text={wantsListText(stillToBuy)} label="Buy what's still needed" className="btn …" />   the builder
 */
export default function BuyOnCardmarket({
  text,
  label = "Buy on Cardmarket",
  className = "btn btn-sm",
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const clip = useClipboard(2400);
  return (
    <div className="inline-flex flex-col items-start gap-1">
      <a
        className={className}
        href={CARDMARKET_WANTS_URL}
        target="_blank"
        rel="noopener noreferrer"
        title="Copies the list and opens your Cardmarket Wants lists"
        onClick={() => clip.copy(text)}
      >
        {clip.state === "copied" ? "List copied" : label}
        <Arrow dir="out" className="ml-1 opacity-70" />
      </a>
      <CopyFeedback
        state={clip.state}
        text={text}
        copied="List copied to the clipboard; paste it into a Cardmarket Wants list"
        boxLabel="The list for Cardmarket's Wants import: copy it"
      />
    </div>
  );
}
