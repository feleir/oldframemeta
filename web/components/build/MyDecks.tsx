"use client";

/**
 * The deck builder's saved decks (lib/saved-decks.ts; components/build/Builder.tsx holds the state and does the saving):
 *
 *   - <MyDecks …/>: the "My decks" fold. This format's saved decks, each opened in one click, renamed or deleted;
 *     how many the other format has; Export (a .json file) and Import. It says plainly where the decks live
 *     (LOCAL_ONLY): in this browser only (nothing syncs, and clearing site data or a private window loses them).
 *   - <SaveForm …/>: the name field shown when a deck is saved for the first time (or saved as a new one).
 *
 * Delete asks once more in place ("Delete Burn? Yes / No") rather than in a browser dialog.
 * The fold's id is MY_DECKS_ID: the site menu's My decks links to /build#my-decks (there is no page of its own), and
 * `focus` (set by the builder from that fragment) opens the fold and scrolls it into view.
 */
import { useEffect, useId, useRef, useState } from "react";
import { MAX_NAME, type SavedDeck } from "@/lib/saved-decks";
import { ago } from "@/lib/recent-decks";
import { tableHref } from "@/lib/table-view";

const linkBtn =
  "inline-flex min-h-11 cursor-pointer items-center text-left underline decoration-ink/45 underline-offset-[3px] hover:decoration-ink md:min-h-8";
const smallBtn = "btn min-h-11 px-3 text-[14px] md:min-h-8 disabled:opacity-60";

/** The fold's id, the fragment the site menu links to (components/site/nav.ts). */
export const MY_DECKS_ID = "my-decks";

/** Where the decks live, in words: shown with the list and wherever a deck is saved. */
export const LOCAL_ONLY =
  "Saved in this browser only. There are no accounts here, so these decks don't follow you to another device or browser, and clearing this site's data (or a private window) deletes them. Export them to keep a copy.";

export function SaveForm({
  defaultName,
  label,
  onSave,
  onCancel,
}: {
  defaultName: string;
  label: string; // the button: "Save" or "Save as new"
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(defaultName);
  return (
    <form
      className="mb-3 rounded-[4px] border border-line bg-sunken px-3 py-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(name);
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="text-[14px] font-semibold">
          Name
        </label>
        <input
          id={id}
          autoFocus
          value={name}
          maxLength={MAX_NAME}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && onCancel()}
          className="min-h-11 w-64 max-w-full rounded-[4px] border border-control bg-surface px-3 text-[15px] text-ink md:min-h-9"
        />
        <button className={`${smallBtn} btn-primary`}>{label}</button>
        <button type="button" className={smallBtn} onClick={onCancel}>
          Cancel
        </button>
      </div>
      <p className="mt-1.5 max-w-[70ch] text-[13.5px] leading-snug text-ink-2">Goes to My decks. {LOCAL_ONLY}</p>
    </form>
  );
}

export default function MyDecks({
  list,
  other,
  current,
  dirty,
  now,
  open = false,
  focus = false,
  message,
  onOpen,
  onRename,
  onDelete,
  onExport,
  onImport,
}: {
  list: SavedDeck[]; // this format's decks, newest first
  other: { count: number; name: string; href: string }; // the other format's saved decks
  current: string | null; // the saved deck on screen
  dirty: boolean; // it has changes not saved yet
  now: number;
  open?: boolean; // shown open (the empty builder)
  focus?: boolean; // opened from the menu (/build#my-decks): open the fold and scroll to it
  message: string; // the last import/export/storage message
  onOpen: (d: SavedDeck) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onExport: () => void;
  onImport: (file: File) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const fold = useRef<HTMLElement>(null);
  const headId = useId();
  useEffect(() => {
    if (!focus || !fold.current) return;
    if (fold.current instanceof HTMLDetailsElement) fold.current.open = true;
    fold.current.scrollIntoView({ block: "start" });
  }, [focus]);
  const total = list.length + other.count;

  const body = (
    <div className="pb-3">
      <p className="mt-1 max-w-[70ch] text-[14px] leading-snug text-ink-2">{LOCAL_ONLY}</p>
      {list.length ? (
        <ul className="mt-2" aria-labelledby={headId}>
          {list.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-1">
              {renaming === d.id ? (
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const v = new FormData(e.currentTarget).get("name");
                    onRename(d.id, typeof v === "string" ? v : d.name);
                    setRenaming(null);
                  }}
                >
                  <label className="sr-only" htmlFor={`${headId}-${d.id}`}>
                    New name for {d.name}
                  </label>
                  <input
                    id={`${headId}-${d.id}`}
                    name="name"
                    autoFocus
                    defaultValue={d.name}
                    maxLength={MAX_NAME}
                    onKeyDown={(e) => e.key === "Escape" && setRenaming(null)}
                    className="min-h-11 w-56 max-w-full rounded-[4px] border border-control bg-surface px-3 text-[15px] text-ink md:min-h-8"
                  />
                  <button className={`${smallBtn} btn-primary`}>Rename</button>
                  <button type="button" className={smallBtn} onClick={() => setRenaming(null)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <>
                  <button type="button" className={`${linkBtn} min-w-0 text-[15px] font-semibold`} onClick={() => onOpen(d)} aria-label={`Open ${d.name}`}>
                    <span className="truncate">{d.name}</span>
                  </button>
                  <span className="num text-[13px] text-muted">
                    {d.main} + {d.side} · saved {ago(d.savedAt, now)}
                    {d.id === current ? (dirty ? " · open here, unsaved changes" : " · open here") : ""}
                  </span>
                  <span className="ml-auto flex gap-1">
                    {deleting !== d.id && (
                      <a className={smallBtn} href={tableHref(d.hash, d.name)} aria-label={`Table view of ${d.name}`}>
                        Table view
                      </a>
                    )}
                    {deleting === d.id ? (
                      <>
                        <span className="self-center text-[14px]">Delete {d.name}?</span>
                        <button
                          type="button"
                          className={`${smallBtn} border-down text-down`}
                          onClick={() => {
                            onDelete(d.id);
                            setDeleting(null);
                          }}
                        >
                          Delete
                        </button>
                        <button type="button" className={smallBtn} onClick={() => setDeleting(null)}>
                          Keep
                        </button>
                      </>
                    ) : (
                      <>
                        <button type="button" className={smallBtn} onClick={() => setRenaming(d.id)} aria-label={`Rename ${d.name}`}>
                          Rename
                        </button>
                        <button type="button" className={smallBtn} onClick={() => setDeleting(d.id)} aria-label={`Delete ${d.name}`}>
                          Delete
                        </button>
                      </>
                    )}
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[15px] text-ink-2">
          {/* `open` is the empty builder: there is no list yet, so no Save deck button to point at. */}
          {open ? "No saved decks here yet. Start a list above, then use Save deck to keep it here." : "No saved decks here yet: use Save deck above your list."}
        </p>
      )}
      {other.count > 0 && (
        <p className="mt-2 text-[14px] text-ink-2">
          {other.count} {other.name} {other.count === 1 ? "deck" : "decks"} saved too:{" "}
          <a className="link" href={other.href}>
            open the {other.name} builder
          </a>
          .
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={smallBtn} onClick={onExport} disabled={!total}>
          Export all ({total})
        </button>
        <button type="button" className={smallBtn} onClick={() => file.current?.click()}>
          Import a file
        </button>
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImport(f);
            e.target.value = "";
          }}
        />
        {message && (
          <span className="text-[14px] text-ink-2" role="status">
            {message}
          </span>
        )}
      </div>
    </div>
  );

  if (open)
    return (
      <section ref={fold} id={MY_DECKS_ID} className="mt-6 scroll-mt-20" aria-labelledby={headId}>
        <h3 id={headId} className="font-serif text-lead font-semibold">
          My decks
        </h3>
        {body}
      </section>
    );
  return (
    <details ref={(el) => void (fold.current = el)} id={MY_DECKS_ID} className="plain mb-4 scroll-mt-20 rounded-[4px] border border-line px-3 py-1">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold" id={headId}>
        My decks ({list.length})
      </summary>
      {body}
    </details>
  );
}
