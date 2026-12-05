// "Submit results" on /events (components/EventSubmitForm.tsx, app/api/submit-event/route.ts): an organiser
// sends an event the sources lack. It travels like a suggestion from /about (lib/contact-delivery.ts: a webhook
// and/or an email; nothing is stored), under the same limits (one shared counter per address, a honeypot).
// The checks and the message text are pure and unit-tested in lib/__tests__/event-submission.test.ts;
// client-safe (components/EventSubmitForm.tsx reads MAX_NOTES).
export const MAX_NOTES = 2000;

export interface EventSubmission {
  organizer: string;
  contact: string; // an email address, a Discord name… whatever reaches them
  event: string;
  date: string; // YYYY-MM-DD
  location: string; // "Store, City, Country", or "MTGO" / "online"
  players: number | null;
  link: string; // standings or decklists (http/https), may be empty
  notes: string;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * The form's fields checked: what is required, a real date not in the future (`today`, YYYY-MM-DD), a player
 * count of 2–5000, a link that is http(s). The link or the notes must carry the results.
 */
export function readSubmission(body: Record<string, unknown>, today: string): { ok: true; value: EventSubmission } | { ok: false; error: string } {
  const organizer = str(body.organizer, 120);
  const contact = str(body.contact, 200);
  const event = str(body.event, 200);
  const date = str(body.date, 10);
  const location = str(body.location, 200);
  const link = str(body.link, 500);
  const notes = str(body.notes, MAX_NOTES);
  const playersText = str(body.players, 6);
  if (!organizer) return { ok: false, error: "Add your name." };
  if (contact.length < 3) return { ok: false, error: "Add a way to reach you (an email address or a Discord name)." };
  if (event.length < 3) return { ok: false, error: "Add the event's name." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date)
    return { ok: false, error: "Add the event's date." };
  if (date > today) return { ok: false, error: "The date is in the future: send the results once it has been played." };
  if (date < "1995-01-01") return { ok: false, error: "Check the date." };
  if (!location) return { ok: false, error: "Add where it was played (or “MTGO”)." };
  let players: number | null = null;
  if (playersText) {
    const n = Number(playersText);
    if (!Number.isInteger(n) || n < 2 || n > 5000) return { ok: false, error: "Players: a whole number, 2 or more." };
    players = n;
  }
  if (link) {
    let u: URL | null = null;
    try {
      u = new URL(link);
    } catch {
      u = null;
    }
    if (!u || (u.protocol !== "https:" && u.protocol !== "http:")) return { ok: false, error: "The link should start with https://." };
  }
  if (!link && notes.length < 10) return { ok: false, error: "Add a link to the standings or decklists, or paste them in the notes." };
  return { ok: true, value: { organizer, contact, event, date, location, players, link, notes } };
}

/** The message as the webhook and the email carry it (the webhook's capped at Discord's 2000 characters). */
export function submissionText(s: EventSubmission, format: string): string {
  const lines = [
    `**Event results submitted** (${format})`,
    `Event: ${s.event}`,
    `Date: ${s.date} · Where: ${s.location}${s.players ? ` · Players: ${s.players}` : ""}`,
    `Organiser: ${s.organizer} · Contact: ${s.contact}`,
  ];
  // Angle brackets: Discord shows the link without a preview card.
  if (s.link) lines.push(`Results: <${s.link}>`);
  if (s.notes) lines.push("", s.notes);
  return lines.join("\n");
}
