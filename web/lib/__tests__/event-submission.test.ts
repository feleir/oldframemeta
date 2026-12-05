import assert from "node:assert/strict";
import test from "node:test";
import { webhookBody } from "../contact-delivery";
import { readSubmission, submissionText } from "../event-submission";

const TODAY = "2026-11-16";
const good = {
  organizer: " Javier ",
  contact: "javier@example.com",
  event: "Premodern Monthly #12",
  date: "2026-11-08",
  location: "Store, Madrid, Spain",
  players: "34",
  link: "https://example.com/standings",
  notes: "",
};

test("readSubmission accepts a complete form and tidies it", () => {
  const r = readSubmission(good, TODAY);
  assert.ok(r.ok);
  assert.equal(r.value.organizer, "Javier");
  assert.equal(r.value.players, 34);
  // Players are optional; notes stand in for a link.
  const r2 = readSubmission({ ...good, players: "", link: "", notes: "1. Burn, 2. Goblins, 3. Elves…" }, TODAY);
  assert.ok(r2.ok);
  assert.equal(r2.value.players, null);
});

test("readSubmission refuses what it can't use", () => {
  const err = (over: Record<string, unknown>) => {
    const r = readSubmission({ ...good, ...over }, TODAY);
    return r.ok ? null : r.error;
  };
  assert.match(err({ organizer: "" })!, /name/);
  assert.match(err({ contact: "x" })!, /reach you/);
  assert.match(err({ date: "2026-02-30" })!, /date/);
  assert.match(err({ date: "2026-12-01" })!, /future/);
  assert.match(err({ location: " " })!, /where/);
  assert.match(err({ players: "1" })!, /Players/);
  assert.match(err({ players: "12.5" })!, /Players/);
  assert.match(err({ link: "javascript:alert(1)" })!, /https/);
  assert.match(err({ link: "", notes: "" })!, /link/);
  assert.equal(err({ event: 42 }), "Add the event's name.");
});

test("the message: fields on lines, link without preview; webhook body never pings", () => {
  const r = readSubmission({ ...good, notes: "@everyone thanks" }, TODAY);
  assert.ok(r.ok);
  const text = submissionText(r.value, "premodern");
  assert.match(text, /^\*\*Event results submitted\*\* \(premodern\)/);
  assert.match(text, /Players: 34/);
  assert.match(text, /Results: <https:\/\/example\.com\/standings>/);
  const body = webhookBody(text + "x".repeat(3000));
  assert.deepEqual(body.allowed_mentions, { parse: [] });
  assert.ok(body.content.length <= 1990);
});
