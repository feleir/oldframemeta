// The contact forms' delivery (webhook, Resend email) and their one shared rate limit.
import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_RESEND_FROM, deliver, deliveryConfig, messageAllowed, webhookBody } from "../contact-delivery";

test("deliveryConfig: a webhook, Resend with a contact address, both, or none", () => {
  assert.equal(deliveryConfig({}), null);
  assert.equal(deliveryConfig({ RESEND_API_KEY: "k" }), null); // no one to send it to
  assert.equal(deliveryConfig({ RESEND_API_KEY: "k", CONTACT_EMAIL: "   " }), null);
  assert.equal(deliveryConfig({ SUGGESTIONS_WEBHOOK_URL: "" }), null);
  assert.deepEqual(deliveryConfig({ SUGGESTIONS_WEBHOOK_URL: "https://hook" }), { webhookUrl: "https://hook", resend: undefined });
  assert.deepEqual(deliveryConfig({ RESEND_API_KEY: "k", CONTACT_EMAIL: " me@example.com " }), { webhookUrl: undefined, resend: { apiKey: "k", to: "me@example.com" } });
});

test("webhookBody: capped below Discord's 2000, mentions off", () => {
  const b = webhookBody("@everyone " + "x".repeat(3000));
  assert.equal(b.content.length, 1990);
  assert.equal(b.text, b.content);
  assert.equal(b.username, "Old Frame Meta");
  assert.deepEqual(b.allowed_mentions, { parse: [] });
});

type Call = { url: string; body: Record<string, unknown>; auth: string | null };
function stub(answers: Record<string, number>) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    const h = new Headers(init.headers);
    calls.push({ url, body: JSON.parse(String(init.body)), auth: h.get("authorization") });
    assert.ok(init.signal, "every send has a timeout");
    const status = answers[url] ?? 200;
    return new Response("nope", { status });
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
}

const both = { webhookUrl: "https://hook", resend: { apiKey: "key", to: "owner@example.com" } };
const msg = { text: "**Suggestion**\n" + "y".repeat(2500), subject: "Suggestion: hi", replyTo: "a@b.c" };

test("deliver: both transports, the webhook capped, the email whole with its reply-to", async (t) => {
  t.mock.method(console, "error", () => {});
  const { calls, fetchFn } = stub({});
  assert.equal(await deliver(both, msg, "suggest", { env: {}, fetchFn }), true);
  const hook = calls.find((c) => c.url === "https://hook")!;
  assert.deepEqual(hook.body, webhookBody(msg.text));
  const mail = calls.find((c) => c.url === "https://api.resend.com/emails")!;
  assert.equal(mail.auth, "Bearer key");
  assert.deepEqual(mail.body, { from: DEFAULT_RESEND_FROM, to: ["owner@example.com"], subject: msg.subject, text: msg.text, reply_to: "a@b.c" });
});

test("deliver: no reply-to when none is given; RESEND_FROM overrides the sender", async () => {
  const { calls, fetchFn } = stub({});
  assert.equal(await deliver({ resend: both.resend }, { ...msg, replyTo: undefined }, "x", { env: { RESEND_FROM: "Me <me@x.org>" }, fetchFn }), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.from, "Me <me@x.org>");
  assert.ok(!("reply_to" in calls[0].body));
});

test("deliver: succeeds when any transport took it, fails when none did; failures logged", async (t) => {
  const logged: unknown[][] = [];
  t.mock.method(console, "error", (...a: unknown[]) => void logged.push(a));
  assert.equal(await deliver(both, msg, "suggest", { env: {}, fetchFn: stub({ "https://hook": 500 }).fetchFn }), true);
  assert.deepEqual(logged, [["suggest:", "webhook 500"]]);
  logged.length = 0;
  assert.equal(await deliver(both, msg, "submit-event", { env: {}, fetchFn: stub({ "https://hook": 404, "https://api.resend.com/emails": 422 }).fetchFn }), false);
  assert.deepEqual(logged.map((l) => l[0]), ["submit-event:", "submit-event:"]);
  assert.match(String(logged[1][1]), /^resend 422 nope/);
});

test("messageAllowed: five per address per ten minutes", () => {
  const t = 1_000_000_000;
  for (let i = 0; i < 5; i++) assert.ok(messageAllowed("203.0.113.9", t + i));
  assert.ok(!messageAllowed("203.0.113.9", t + 10));
  assert.ok(messageAllowed("203.0.113.10", t + 10));
  assert.ok(messageAllowed("203.0.113.9", t + 11 * 60_000));
});

test("messageAllowed: rotating IPs cannot reset an active sender's rate limit", () => {
  const t = 2_000_000_000;
  const spammer = "198.51.100.77";
  for (let i = 0; i < 5; i++) assert.ok(messageAllowed(spammer, t + i));
  assert.ok(!messageAllowed(spammer, t + 10));
  // Flood with >5000 distinct IPs while the spammer stays active: LRU eviction drops only stale keys.
  for (let i = 0; i < 5_100; i++) {
    assert.ok(messageAllowed(`10.0.${Math.floor(i / 250)}.${i % 250}`, t + 20));
    if (i % 1_000 === 0) assert.ok(!messageAllowed(spammer, t + 20));
  }
  assert.ok(!messageAllowed(spammer, t + 30));
});
