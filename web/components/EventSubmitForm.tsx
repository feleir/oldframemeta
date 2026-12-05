"use client";

// "Submit results" on /events: an organiser sends an event the sources lack. Posts JSON to /api/submit-event
// (checked by lib/event-submission.ts, delivered like a suggestion; nothing stored). A hidden "website" field
// catches bots. Built on components/ui/usePostForm.ts and FormField.tsx, like components/SuggestionForm.tsx.
import FormField, { Honeypot, SentNote } from "@/components/ui/FormField";
import { usePostForm } from "@/components/ui/usePostForm";
import { MAX_NOTES } from "@/lib/event-submission";

const field = "min-h-11 w-full rounded-[4px] border border-control bg-surface px-3 text-[15px] text-ink";

export default function EventSubmitForm() {
  const { state, submit, reset } = usePostForm("/api/submit-event", (data) => Object.fromEntries(data));

  if (state.kind === "sent") return <SentNote note="We will reply if anything is unclear." onAgain={reset} />;

  const today = new Date().toISOString().slice(0, 10);
  return (
    <form onSubmit={submit} className="mt-4 grid gap-4 sm:grid-cols-2">
      <FormField id="ev-organizer" label="Your name">
        <input id="ev-organizer" name="organizer" required maxLength={120} autoComplete="name" className={field} />
      </FormField>
      <FormField id="ev-contact" label="How to reach you" hint="An email address or a Discord name.">
        <input id="ev-contact" name="contact" required minLength={3} maxLength={200} className={field} />
      </FormField>
      <FormField id="ev-event" label="Event name">
        <input id="ev-event" name="event" required minLength={3} maxLength={200} className={field} />
      </FormField>
      <FormField id="ev-date" label="Date">
        <input id="ev-date" name="date" type="date" required max={today} className={field} />
      </FormField>
      <FormField id="ev-location" label="Location" hint="Store, city and country, or MTGO.">
        <input id="ev-location" name="location" required maxLength={200} className={field} />
      </FormField>
      <FormField id="ev-players" label="Players">
        <input id="ev-players" name="players" type="number" inputMode="numeric" min={2} max={5000} className={`${field} sm:max-w-[10rem]`} />
      </FormField>
      <div className="sm:col-span-2">
        <FormField id="ev-link" label="Link to standings or decklists" hint="A spreadsheet, a Melee or Discord post, a folder of photos…">
          <input id="ev-link" name="link" type="url" maxLength={500} placeholder="https://" className={field} />
        </FormField>
      </div>
      <div className="sm:col-span-2">
        <FormField id="ev-notes" label="Anything else" hint="Without a link, paste the standings and lists here.">
          <textarea id="ev-notes" name="notes" maxLength={MAX_NOTES} rows={5} className="w-full rounded-[4px] border border-control bg-surface px-3 py-2 text-[15px] text-ink" />
        </FormField>
      </div>
      <Honeypot id="ev-website" />
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button type="submit" disabled={state.kind === "sending"} className="btn btn-primary disabled:opacity-60">
          {state.kind === "sending" ? "Sending…" : "Send results"}
        </button>
        {state.kind === "error" ? (
          <p role="alert" className="text-[14px] font-semibold text-ink">
            {state.message}
          </p>
        ) : (
          <p className="text-xs text-muted">Sent to the site&apos;s maintainer, not published or stored here.</p>
        )}
      </div>
    </form>
  );
}
