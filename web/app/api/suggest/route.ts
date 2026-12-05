// POST /api/suggest: forwards a suggestion from /about to the owner (lib/contact-delivery.ts: a webhook and/or
// an email through Resend; nothing is stored). Limits: 2000 characters, a 64 kB body, five messages per address
// per ten minutes (shared with /api/submit-event), and a honeypot field that silently drops bots.
import { headers } from "next/headers";
import { clientIpOfHeaders } from "@/lib/client-ip";
import { deliver, deliveryConfig, messageAllowed } from "@/lib/contact-delivery";
import { readBody } from "@/lib/private-response";
import { sameOriginJsonPost } from "@/lib/same-origin-post";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-dynamic";

const MAX_CHARS = 2000;
const MAX_BODY = 64_000;

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

export async function POST(request: Request) {
  const refused = sameOriginJsonPost(request, SITE_URL); // 403 unless JSON from this site's own pages
  if (refused) return refused;
  const cfg = deliveryConfig();
  if (!cfg) return Response.json({ error: "Suggestions are not set up on this site yet." }, { status: 503 });

  const read = await readBody(request, MAX_BODY);
  if ("response" in read) return read.response;
  if (typeof read.body !== "object" || read.body === null) return Response.json({ error: "Bad request." }, { status: 400 });
  const body = read.body as Record<string, unknown>;
  if (str(body.website, 10)) return Response.json({ ok: true }); // honeypot: pretend it worked
  const message = str(body.message, MAX_CHARS);
  if (message.length < 5) return Response.json({ error: "Write a few words first." }, { status: 400 });
  const email = str(body.email, 200);
  const page = str(body.page, 300);

  const h = await headers();
  const ip = clientIpOfHeaders(h); // lib/client-ip.ts: X-Forwarded-For is the client's to write, so not read

  if (!messageAllowed(ip)) return Response.json({ error: "Too many messages; try again in ten minutes." }, { status: 429 });

  const lines = [`**Suggestion** (${h.get("x-format") ?? "premodern"}${page ? `, from ${page}` : ""})`, message];
  if (email) lines.push(`Reply to: ${email}`);
  const subject = `Suggestion: ${message.replace(/\s+/g, " ").slice(0, 60)}${message.length > 60 ? "…" : ""}`;
  // Only pass reply-to when the contact looks like an email address (contains @ and no whitespace).
  const replyTo = /^[^\s@]+@[^\s@]+$/.test(email) ? email : undefined;
  if (!(await deliver(cfg, { text: lines.join("\n"), subject, replyTo }, "suggest"))) {
    return Response.json({ error: "Could not deliver the message. Try again later." }, { status: 502 });
  }
  return Response.json({ ok: true });
}
