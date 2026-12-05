"use client";

// Suggestion form on /about. Posts JSON to /api/suggest (message, optional reply address, the
// page it was sent from) through components/ui/usePostForm.ts. A hidden "website" field (Honeypot)
// catches bots: anything in it is dropped.
import { useState } from "react";
import FormField, { Honeypot, SentNote } from "@/components/ui/FormField";
import { usePostForm } from "@/components/ui/usePostForm";

const MAX = 2000;

export default function SuggestionForm() {
  const [length, setLength] = useState(0);
  const { state, submit, reset } = usePostForm(
    "/api/suggest",
    (data) => ({
      message: data.get("message"),
      email: data.get("email"),
      website: data.get("website"),
      page: document.referrer || null,
    }),
    () => setLength(0),
  );

  if (state.kind === "sent") return <SentNote onAgain={reset} />;

  return (
    <form onSubmit={submit} className="mt-3 space-y-3" aria-describedby="suggest-help">
      <FormField id="suggest-message" label="Your suggestion" hintId="suggest-help" hint={`${length}/${MAX}. Name the page or the archetype if it is about one.`}>
        <textarea
          id="suggest-message"
          name="message"
          required
          minLength={5}
          maxLength={MAX}
          rows={5}
          onChange={(e) => setLength(e.target.value.length)}
          className="w-full rounded-[4px] border border-control bg-surface px-3 py-2 text-[15px] text-ink"
          placeholder="Which page, what you expected, what you saw."
        />
      </FormField>
      <FormField id="suggest-email" label="Reply address (optional)">
        <input
          id="suggest-email"
          name="email"
          type="email"
          maxLength={200}
          autoComplete="email"
          className="min-h-11 w-full rounded-[4px] border border-control bg-surface px-3 text-[15px] text-ink sm:max-w-sm"
        />
      </FormField>
      <Honeypot id="suggest-website" />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={state.kind === "sending"} className="btn btn-primary disabled:opacity-60">
          {state.kind === "sending" ? "Sending…" : "Send"}
        </button>
        {state.kind === "error" ? (
          <p role="alert" className="text-[14px] font-semibold text-ink">
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
