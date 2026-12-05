// POST /api/submit-event: "Submit results" on /events. Checked by lib/event-submission.ts, then delivered like a
// suggestion (lib/contact-delivery.ts: a webhook with mentions off and/or an email; nothing is stored). A 64 kB
// body at most; shares the suggestions' rate limit.
import { headers } from "next/headers";
import { clientIpOfHeaders } from "@/lib/client-ip";
import { deliver, deliveryConfig, messageAllowed } from "@/lib/contact-delivery";
import { readSubmission, submissionText } from "@/lib/event-submission";
import { readBody } from "@/lib/private-response";
import { sameOriginJsonPost } from "@/lib/same-origin-post";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-dynamic";

const MAX_BODY = 64_000;

export async function POST(request: Request) {
  const refused = sameOriginJsonPost(request, SITE_URL); // 403 unless JSON from this site's own pages
  if (refused) return refused;
  const cfg = deliveryConfig();
  if (!cfg) return Response.json({ error: "Submissions are not set up on this site yet." }, { status: 503 });
  const read = await readBody(request, MAX_BODY);
  if ("response" in read) return read.response;
  if (typeof read.body !== "object" || read.body === null) return Response.json({ error: "Bad request." }, { status: 400 });
  const body = read.body as Record<string, unknown>;
  if (typeof body.website === "string" && body.website.trim()) return Response.json({ ok: true }); // honeypot: pretend it worked
  const r = readSubmission(body, new Date().toISOString().slice(0, 10));
  if (!r.ok) return Response.json({ error: r.error }, { status: 400 });

  const h = await headers();
  const ip = clientIpOfHeaders(h); // lib/client-ip.ts: X-Forwarded-For is the client's to write, so not read
  if (!messageAllowed(ip)) return Response.json({ error: "Too many messages; try again in ten minutes." }, { status: 429 });

  const text = submissionText(r.value, h.get("x-format") ?? "premodern");
  // The contact is the email's reply-to only when it looks like an address (it may be a Discord name).
  const replyTo = r.value.contact.includes("@") ? r.value.contact : undefined;
  if (!(await deliver(cfg, { text, subject: `Event results: ${r.value.event.slice(0, 80)}`, replyTo }, "submit-event"))) {
    return Response.json({ error: "Could not deliver the message. Try again later." }, { status: 502 });
  }
  return Response.json({ ok: true });
}
