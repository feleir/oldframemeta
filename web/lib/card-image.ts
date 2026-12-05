// Responsive Scryfall card images. Scryfall serves each printing at fixed widths under the same path, only the
// size segment differs (…/small/front/… 146 px, …/normal/front/… 488 px), so one stored URL of either size
// gives both. Images shown small (the archetype page's key cards at ~120 px, X-points tiles, the sample hand)
// list both in srcset: a 1x phone takes the 10 KB small file instead of the 60 KB normal one, a 3x phone
// still gets a sharp normal. Tiny thumbnails (under ~50 px) keep image_small alone: it covers 3x already.

const SIZE = /\/(small|normal|large|png|border_crop)\//;

/** The same Scryfall image at another size; null for no URL, unchanged for a URL that is not Scryfall's. */
export function scryfallSize(url: string | null | undefined, size: "small" | "normal"): string | null {
  if (!url) return null;
  return SIZE.test(url) ? url.replace(SIZE, `/${size}/`) : url;
}

/**
 * src and srcSet for a card image from either stored size. `src` is the small file (the fallback without srcset
 * support, and what most small slots pick); srcSet adds the normal one. A URL that is not Scryfall's gets no
 * srcSet: there is no second size to offer.
 */
export function cardSrcSet(url: string | null | undefined): { src: string; srcSet?: string } | null {
  if (!url) return null;
  if (!SIZE.test(url)) return { src: url };
  const small = scryfallSize(url, "small")!;
  return { src: small, srcSet: `${small} 146w, ${scryfallSize(url, "normal")} 488w` };
}
