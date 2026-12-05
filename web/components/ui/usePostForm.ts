"use client";
// A public form that posts JSON (components/SuggestionForm.tsx, components/EventSubmitForm.tsx): the
// sending/sent/error states and the shared error wording. `toBody` turns the form's fields into the
// JSON body; `onSent` runs after a send succeeded and the form was reset (before "sent" shows).
//
//   const { state, submit, reset } = usePostForm("/api/suggest", (fd) => ({ message: fd.get("message") }));
//   <form onSubmit={submit}>…</form>; state.kind === "sent" ? <SentNote onAgain={reset} /> : …
import { useState, type FormEvent } from "react";

export type PostFormState = { kind: "idle" } | { kind: "sending" } | { kind: "sent" } | { kind: "error"; message: string };

export function usePostForm(url: string, toBody: (data: FormData) => unknown, onSent?: () => void) {
  const [state, setState] = useState<PostFormState>({ kind: "idle" });

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const body = toBody(new FormData(form));
    setState({ kind: "sending" });
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) {
        const answer = (await res.json().catch(() => null)) as { error?: string } | null;
        setState({ kind: "error", message: answer?.error ?? "Could not send. Try again in a minute." });
        return;
      }
      form.reset();
      onSent?.();
      setState({ kind: "sent" });
    } catch {
      setState({ kind: "error", message: "Could not send. Check your connection and try again." });
    }
  }

  return { state, submit, reset: () => setState({ kind: "idle" }) };
}
