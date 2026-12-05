// The parts of a public form (components/SuggestionForm.tsx, components/EventSubmitForm.tsx; the
// sending itself is components/ui/usePostForm.ts): a labelled field, the bots' honeypot and the
// "Thanks, received" note. Server and client safe.
import type { ReactNode } from "react";

/** A field with its label above and an optional hint below (`hintId` lets the form or input point at it). */
export default function FormField({ id, label, hint, hintId, children }: { id: string; label: string; hint?: ReactNode; hintId?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="micro mb-1 block">
        {label}
      </label>
      {children}
      {hint && (
        <p id={hintId} className="mt-1 text-xs text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

/** Hidden from people, filled by bots: the API drops anything with a `website`. */
export function Honeypot({ id }: { id: string }) {
  return (
    <div className="hidden" aria-hidden="true">
      <label htmlFor={id}>Website</label>
      <input id={id} name="website" type="text" tabIndex={-1} autoComplete="off" />
    </div>
  );
}

/** What a form turns into once sent: "Thanks, received." (and `note`), with a way to send another. */
export function SentNote({ note, onAgain }: { note?: string; onAgain: () => void }) {
  return (
    <p role="status" className="mt-3 border-l-2 border-rule bg-sunken px-3 py-2 text-[15px] text-ink">
      Thanks, received.{note ? ` ${note}` : ""}{" "}
      <button type="button" className="link" onClick={onAgain}>
        Send another
      </button>
    </p>
  );
}
