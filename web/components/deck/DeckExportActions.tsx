import type { ReactNode } from "react";
import BuyOnCardmarket from "@/components/BuyOnCardmarket";
import CopyButton from "@/components/CopyButton";
import { Arrow } from "@/components/ui/Glyph";

/**
 * A deck's export buttons, for a flex row the caller owns (renders siblings): Copy list (MTGO text), then
 * `children` (e.g. "Open in builder"), Download .txt, and the buy links given in `buy` (Buy on Cardmarket copies
 * the Wants text; Buy on TCGplayer opens its mass entry). `needed` (the builder, once cards are ticked "I own
 * this"): the same shop's link again for the cards still to buy, "Buy what's still needed".
 *
 *   <div className="flex flex-wrap items-start gap-2">
 *     <DeckExportActions text={deckText(list)} name="Burn-Player" buy={{ wants: wantsListText(list) }}>…</DeckExportActions>
 *   </div>
 *
 * `name` is the file's name without ".txt" (anything but letters and digits becomes "-"). `size`: "sm" (the deck
 * page's 40 px buttons) or "xs" (the builder's export, 36 px). Why: the deck page and the builder built the same
 * row and the same .txt download by hand.
 */
const SIZE = {
  sm: "btn btn-sm",
  xs: "btn min-h-9 gap-0 px-3 text-small font-medium",
} as const;

/** A data: URL that downloads `text` as a plain-text file. */
export const txtHref = (text: string) => `data:text/plain;charset=utf-8,${encodeURIComponent(text)}`;

/** A file name from free text: "Mono Red/Burn" + ".txt" → "Mono-Red-Burn.txt". */
export const txtFile = (name: string) => `${name.replace(/[^A-Za-z0-9]+/g, "-")}.txt`;

export default function DeckExportActions({
  text,
  name,
  buy,
  needed,
  size = "sm",
  children,
}: {
  text: string;
  name: string;
  buy?: { wants?: string; tcgplayer?: string } | null;
  needed?: { wants?: string; tcgplayer?: string } | null;
  size?: keyof typeof SIZE;
  children?: ReactNode;
}) {
  return (
    <>
      <CopyButton text={text} label="Copy list" size={size} />
      {children}
      <a className={SIZE[size]} href={txtHref(text)} download={txtFile(name)}>
        Download .txt
      </a>
      {buy?.wants !== undefined && <BuyOnCardmarket text={buy.wants} className={SIZE[size]} />}
      {buy?.tcgplayer !== undefined && (
        <a className={SIZE[size]} href={buy.tcgplayer} target="_blank" rel="noopener noreferrer">
          Buy on TCGplayer
          <Arrow dir="out" className="ml-1 opacity-70" />
        </a>
      )}
      {needed?.wants !== undefined && <BuyOnCardmarket text={needed.wants} label="Buy what's still needed" className={SIZE[size]} />}
      {needed?.tcgplayer !== undefined && (
        <a
          className={SIZE[size]}
          href={needed.tcgplayer}
          target="_blank"
          rel="noopener noreferrer"
          title="TCGplayer's mass entry with the cards not ticked as owned, main + sideboard"
        >
          Buy what&apos;s still needed
          <Arrow dir="out" className="ml-1 opacity-70" />
        </a>
      )}
    </>
  );
}
