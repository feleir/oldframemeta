"use client";
/**
 * A card-name text field with suggestions (the ARIA 1.2 combobox pattern): typing lists up to 8 of
 * `names` that match by prefix, a word's start, anywhere or with a typo or two (lib/name-match.ts);
 * ↑/↓ move through them, Enter picks the highlighted one or else the top match and submits the
 * form, Escape closes the list (a second Escape clears the field), a click or tap picks and submits.
 *
 *   <form …><CardCombobox name="card" names={played} id="decks-card" label="Add a card" placeholder="e.g. Opalescence" /></form>
 *
 * Server-rendered as a plain text input of the form, so without JavaScript the GET form still works
 * (the page then offers "Did you mean …" for a name that matches no card). `names` should be the most
 * played first: that order breaks ties.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { useCombobox } from "@/components/ui/combobox";
import { nameIndex, suggestNames } from "@/lib/name-match";

const LIMIT = 8;

export default function CardCombobox({
  name,
  names,
  id,
  label,
  placeholder,
  defaultValue = "",
  className = "",
  submitOnPick = true,
}: {
  name: string; // the form field
  names: string[];
  id?: string;
  label: string; // the accessible name (visually hidden here; pass a visible label around it if wanted)
  placeholder?: string;
  defaultValue?: string;
  className?: string; // the input's classes
  submitOnPick?: boolean; // picking a suggestion submits the form (default)
}) {
  const auto = useId();
  const inputId = id ?? `cb${auto}`;
  const listId = `${inputId}-list`;
  const index = useMemo(() => nameIndex(names), [names]);
  const [value, setValue] = useState(defaultValue);
  const input = useRef<HTMLInputElement>(null);
  const options = useMemo(() => (value.trim() ? suggestNames(index, value, LIMIT) : []), [index, value]);
  const cb = useCombobox(options.length, { listId, wrapThroughInput: true });
  const { active, setActive, open, setOpen } = cb;
  const shown = open && options.length > 0;
  useEffect(() => {
    if (shown && active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [shown, active, listId]);

  const pick = (choice: string) => {
    // Commit the value to the DOM before the form reads it.
    flushSync(() => {
      setValue(choice);
      setOpen(false);
      setActive(-1);
    });
    if (submitOnPick) input.current?.form?.requestSubmit();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (cb.onArrows(e, shown)) return;
    if (e.key === "Enter") {
      // The highlighted suggestion, or the top match: "tradewind" + Enter means Tradewind Rider.
      const choice = shown && active >= 0 ? options[active] : options[0];
      if (choice && choice !== value) {
        e.preventDefault();
        pick(choice);
      }
    } else if (e.key === "Escape") {
      if (shown) {
        e.preventDefault();
        setOpen(false);
        setActive(-1);
      } else if (value) {
        e.preventDefault();
        setValue("");
      }
    }
  };

  return (
    <span className="relative inline-block">
      <label htmlFor={inputId} className="sr-only">
        {label}
      </label>
      <input
        ref={input}
        id={inputId}
        type="text"
        name={name}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
        {...cb.inputProps(shown)}
        onChange={(e) => {
          setValue(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
        onFocus={() => value && setOpen(true)}
        onBlur={() => setOpen(false)}
        className={className}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label={`${label}: suggestions`}
        hidden={!shown}
        className="absolute top-full left-0 z-30 mt-1 max-h-80 w-max max-w-[min(22rem,calc(100vw-32px))] min-w-full overflow-y-auto rounded-[4px] border border-control bg-surface py-1 shadow-lg"
      >
        {shown &&
          options.map((o, i) => (
            <li
              key={o}
              {...cb.optionProps(i)}
              // mousedown, not click: the field keeps focus (no blur closing the list first).
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o);
              }}
              onMouseMove={() => setActive(i)}
              className={`flex min-h-11 cursor-pointer items-center px-3 text-[14px] md:min-h-9 ${i === active ? "bg-ink text-bg" : "text-ink"}`}
            >
              {o}
            </li>
          ))}
      </ul>
      <span className="sr-only" aria-live="polite">
        {open && value.trim() ? (options.length ? `${options.length} suggestion${options.length === 1 ? "" : "s"}, first ${options[0]}` : "No card by that name") : ""}
      </span>
    </span>
  );
}
