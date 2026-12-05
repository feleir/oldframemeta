"use client";

import { useEffect, useState } from "react";
import { readRemovedMarker } from "@/lib/share-links";

/**
 * "Filters were removed from this link — reapply": shown when lib/page-cache.ts opened a link from
 * outside the site without some of its filters (lib/share-links.ts). The redirect names the link as it
 * came in the URL's fragment (`#filters-removed=…`), which never reaches the server, so the page stays
 * the cached one; "reapply" opens that link from this page, as a link inside the site.
 */
export default function FiltersRemoved() {
  const [link, setLink] = useState<string | null>(null);
  useEffect(() => {
    const read = () => {
      const v = readRemovedMarker(window.location.hash);
      if (v === null) return;
      setLink(v);
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
    };
    read();
  }, []);
  if (link === null) return null;
  return (
    <p role="status" className="mb-5 flex flex-wrap items-baseline gap-x-2 rounded-md border border-line bg-sunken px-3 py-2 text-[14px] text-ink-2">
      <span>
        Filters were removed from this link{link ? " — " : "."}
        {link && (
          <a className="link" href={link}>
            reapply
          </a>
        )}
      </span>
      <button type="button" className="link ml-auto text-[13px] text-muted" onClick={() => setLink(null)}>
        Dismiss
      </button>
    </p>
  );
}
