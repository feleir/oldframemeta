// How a message from a contact form (a suggestion from /about: app/api/suggest/route.ts; event results from
// /events: app/api/submit-event/route.ts) reaches the owner. Nothing is stored: the site has no writable store for
// them. Two transports, either or both:
// - SUGGESTIONS_WEBHOOK_URL gets a JSON `content` message (the shape Discord, Slack-compatible and most "incoming
//   webhook" services accept), with mentions off so a pasted "@everyone" pings no one;
// - RESEND_API_KEY + CONTACT_EMAIL sends it as an email through Resend's API (Fly has no email service of its own).
//   RESEND_FROM overrides the sender.
// The one rate limit of both forms (five messages per address per ten minutes, counted together) is here too.
// Each route keeps only its own checks and its text. Server code; no "server-only" import so that
// lib/__tests__/contact-delivery.test.ts can load it (the environment and fetch are parameters).
import { processSingleton } from "./process-singleton";
import { TokenBuckets } from "./rate-limit";

/** Resend's sender when RESEND_FROM is unset: without a verified domain it must be onboarding@resend.dev. */
export const DEFAULT_RESEND_FROM = "Old Frame Meta <onboarding@resend.dev>";
const TIMEOUT_MS = 8000;
const WINDOW_MS = 10 * 60_000;
const PER_WINDOW = 5;

type Env = Record<string, string | undefined>;

/** The configured transports: a webhook URL, Resend + the owner's address, or both. */
export interface DeliveryConfig {
  webhookUrl?: string;
  resend?: { apiKey: string; to: string };
}

/** The transports `env` configures, or null when there is none (the forms answer 503 and are not shown). */
export function deliveryConfig(env: Env = process.env): DeliveryConfig | null {
  const webhookUrl = env.SUGGESTIONS_WEBHOOK_URL || undefined;
  const apiKey = env.RESEND_API_KEY;
  const to = contactEmail(env);
  const resend = apiKey && to ? { apiKey, to } : undefined;
  return webhookUrl || resend ? { webhookUrl, resend } : null;
}

/** The owner's address (CONTACT_EMAIL), shown on /about, or null when unset or blank. */
export function contactEmail(env: Env = process.env): string | null {
  return env.CONTACT_EMAIL?.trim() || null;
}

/** Discord (and Slack-compatible) webhook body: `content` (`text` for Slack), capped below Discord's 2000, no mentions parsed. */
export function webhookBody(content: string): { content: string; text: string; username: string; allowed_mentions: { parse: never[] } } {
  const c = content.slice(0, 1990);
  return { content: c, text: c, username: "Old Frame Meta", allowed_mentions: { parse: [] } };
}

export interface Message {
  /** The whole message: the email's body, and the webhook's (capped by webhookBody). */
  text: string;
  subject: string;
  /** The email's reply-to, already checked by the caller; none when empty. */
  replyTo?: string;
}

async function toWebhook(url: string, text: string, fetchFn: typeof fetch) {
  const res = await fetchFn(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(webhookBody(text)),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`webhook ${res.status}`);
}

// Resend (https://resend.com/docs/api-reference/emails/send-email). Without a verified domain the sender must be
// onboarding@resend.dev and the recipient the account's own address, which is exactly this case: one owner
// receiving their own site's messages.
async function toEmail(cfg: { apiKey: string; to: string }, m: Message, from: string, fetchFn: typeof fetch) {
  const res = await fetchFn("https://api.resend.com/emails", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({ from, to: [cfg.to], subject: m.subject, text: m.text, ...(m.replyTo ? { reply_to: m.replyTo } : {}) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`resend ${res.status} ${(await res.text()).slice(0, 200)}`);
}

/**
 * Sends `m` to every transport in `cfg`. True when at least one of them took it; each failure is logged as
 * `logPrefix: message`.
 */
export async function deliver(
  cfg: DeliveryConfig,
  m: Message,
  logPrefix: string,
  { env = process.env, fetchFn = fetch }: { env?: Env; fetchFn?: typeof fetch } = {},
): Promise<boolean> {
  const sends: Promise<void>[] = [];
  if (cfg.webhookUrl) sends.push(toWebhook(cfg.webhookUrl, m.text, fetchFn));
  if (cfg.resend) sends.push(toEmail(cfg.resend, m, env.RESEND_FROM ?? DEFAULT_RESEND_FROM, fetchFn));
  const results = await Promise.allSettled(sends);
  const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  for (const f of failed) console.error(`${logPrefix}:`, (f.reason as Error).message);
  return failed.length < results.length;
}

// One counter for both forms, per client address (lib/client-ip.ts): five messages per ten minutes
// (burst 5, one token refilled every 2 minutes), LRU-bounded via TokenBuckets so rotating IPs cannot clear
// every other address's limit.
const limiter = processSingleton("suggestRate", () => {
  let clock = Date.now();
  return {
    setNow(t: number) {
      clock = t;
    },
    buckets: new TokenBuckets({ burst: PER_WINDOW, everyMs: WINDOW_MS / PER_WINDOW, maxKeys: 5_000, now: () => clock }),
  };
});

/** Whether `ip` may send another message now (and counts it): five per ten minutes across both forms. */
export function messageAllowed(ip: string, now = Date.now()): boolean {
  limiter.setNow(now);
  return limiter.buckets.take(ip);
}
