"use client";

// Root error boundary: catches failures in RootLayout itself (where app/error.tsx cannot run),
// so a layout or startup database failure never shows Next.js's unstyled crash page. Must render
// its own <html> and <body> and stay self-contained.
import { useEffect } from "react";
import "./globals.css";

export default function GlobalError({
  error,
  reset,
  retry,
}: {
  error: Error & { digest?: string };
  reset?: () => void;
  retry?: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const tryAgain = () => {
    if (retry) retry();
    else if (reset) reset();
    else window.location.reload();
  };

  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-bg text-ink">
        <main className="mx-auto flex w-full max-w-6xl flex-1 items-center justify-center px-4 py-16">
          <div className="text-center">
            <h1 className="font-serif text-2xl font-semibold">Data temporarily unavailable</h1>
            <p className="mt-2 text-ink-2">The database did not answer. This usually clears within a minute.</p>
            <p className="mt-4 flex items-center justify-center gap-3 text-sm">
              <button
                type="button"
                onClick={tryAgain}
                className="inline-flex min-h-9 items-center rounded-lg border border-line-strong bg-surface px-3 font-medium text-ink hover:bg-sunken"
              >
                Try again
              </button>
              {/* Full document navigation: RootLayout and the Next.js router may have failed. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/" className="link">
                Back to the metagame
              </a>
            </p>
          </div>
        </main>
      </body>
    </html>
  );
}
