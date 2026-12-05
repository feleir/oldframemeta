// Graceful HTML 503 / 429 refusal page (lib/page-cache.ts): human browsers see a compact, self-contained page in the
// site's paper theme instead of a raw text/plain error, while RSC navigations, curl, APIs and bots keep text/plain.
// Unit-tested in lib/__tests__/busy-page.test.ts.
import type { IncomingHttpHeaders } from "node:http";
import { header, safeLocation } from "./page-cache-rules";

const ESC: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESC[c]);
}

/** Whether a request is a human browser expecting a full HTML document (not a Next.js RSC fetch or plain/API client). */
export function wantsHtml(req: { headers: IncomingHttpHeaders }): boolean {
  return header(req, "rsc") !== "1" && (header(req, "accept") ?? "").toLowerCase().includes("text/html");
}

export interface BusyOptions {
  status: number;
  text: string;
  retryAfterSec?: number;
  unfilteredHref?: string | null;
}

const STYLE = [
  ":root{color-scheme:light dark;--bg:#f5f1e8;--ink:#1c1917;--muted:#57534e;--line:#d6d0c4}",
  "@media(prefers-color-scheme:dark){:root{--bg:#12110f;--ink:#e7e5e4;--muted:#a8a29e;--line:#2e2b27}}",
  "*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,sans-serif}",
  "main{width:100%;max-width:460px;border-top:2px solid var(--ink);padding-top:20px}",
  ".code{margin:0 0 6px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}",
  "h1{margin:0 0 12px;font:700 28px/1.2 Georgia,'Times New Roman',serif}",
  "p{margin:0 0 14px}.hint{font-size:14px;color:var(--muted)}",
  ".act{display:flex;flex-wrap:wrap;align-items:center;gap:14px;margin-top:20px;padding-top:16px;border-top:1px solid var(--line)}",
  ".btn{display:inline-block;padding:8px 14px;background:var(--ink);color:var(--bg);text-decoration:none;font-weight:600;font-size:14px;border-radius:3px}",
  ".link{color:var(--ink);text-underline-offset:3px;font-size:14px}",
  "a:focus-visible{outline:2px solid var(--ink);outline-offset:2px}",
].join("");

/**
 * Response content type and body for a 503/429 refusal: self-contained HTML for browsers (`wantsHtml`), or the plain
 * message otherwise. All interpolated text and attributes are HTML-escaped; `unfilteredHref` is accepted only as a
 * safe same-site relative path.
 */
export function busyBody(req: { headers: IncomingHttpHeaders }, o: BusyOptions): { contentType: string; body: string } {
  if (!wantsHtml(req)) return { contentType: "text/plain; charset=utf-8", body: o.text };
  const code = Number.isInteger(o.status) && o.status >= 100 && o.status <= 599 ? String(o.status) : "";
  const msg = o.text.trim();
  const retrySec = o.retryAfterSec !== undefined && Number.isFinite(o.retryAfterSec) && o.retryAfterSec > 0 ? Math.ceil(o.retryAfterSec) : null;
  const unfiltered = o.unfilteredHref ? safeLocation(o.unfilteredHref, "http://localhost") : null;
  const parts = [
    code ? `<p class="code">HTTP ${escapeHtml(code)}</p>` : "",
    "<h1>Old Frame Meta is busy</h1>",
    msg ? `<p>${escapeHtml(msg)}</p>` : "",
    retrySec !== null ? `<p class="hint">Try again in about ${retrySec} ${retrySec === 1 ? "second" : "seconds"}.</p>` : "",
    '<div class="act">',
    '<a class="btn" href="" onclick="location.reload();return false">Try again</a>',
    unfiltered ? `<a class="link" href="${escapeHtml(unfiltered)}">Open unfiltered page</a>` : "",
    '<a class="link" href="/">Back to home</a>',
    "</div>",
  ].join("");
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Old Frame Meta is busy</title><style>${STYLE}</style></head><body><main>${parts}</main></body></html>`;
  return { contentType: "text/html; charset=utf-8", body: html };
}
