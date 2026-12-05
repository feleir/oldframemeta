"use client";

// Shown in place of a page that failed to render, inside the site header and footer (the root
// layout is above this boundary). In practice: the local SQLite database is unavailable or being
// refreshed. Error boundaries must be client components, so this file has no site chrome of its own.
import Link from "next/link";
import { useEffect } from "react";

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="py-16 text-center">
      <h1 className="text-2xl font-semibold">Data temporarily unavailable</h1>
      <p className="mt-2 text-ink-2">The database did not answer. This usually clears within a minute.</p>
      <p className="mt-4 flex items-center justify-center gap-3 text-sm">
        <button
          type="button"
          onClick={() => retry()}
          className="inline-flex min-h-9 items-center rounded-lg border border-line-strong bg-surface px-3 font-medium text-ink hover:bg-sunken"
        >
          Try again
        </button>
        <Link href="/" className="link">
          Back to the metagame
        </Link>
      </p>
    </div>
  );
}
