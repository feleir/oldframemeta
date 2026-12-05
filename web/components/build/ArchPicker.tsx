"use client";

/**
 * The builder's "Compared with" archetype (Checks.tsx): a text box that finds an archetype as you type (a native
 * <datalist>: the browser filters, the keyboard and screen readers work as for any combo box), the one compared with
 * now and then the most played first (Arch.decks, in the format's default range), with the deck count beside each.
 * Picking one (typing or choosing a whole name) compares with it at once; "No archetype" stops comparing. Leaving the
 * box with a part of a name puts the current one back.
 *
 *   <ArchPicker id="arch" archetypes={[{ slug: "burn", name: "Burn", decks: 312 }]} current="burn" onPick={setArch} />
 *
 * Why not a <select>: the formats have 60 to 120 archetypes, alphabetical, and a phone's wheel of them was the slowest
 * step of starting a comparison.
 */
import { useId, useState } from "react";
import type { Arch } from "./Builder";

const NONE = "No archetype";

/** Current first, then by decks played (most first), then by name. */
export function pickerOrder(archetypes: Arch[], current: string | null): Arch[] {
  return [...archetypes].sort(
    (a, b) => Number(b.slug === current) - Number(a.slug === current) || (b.decks ?? 0) - (a.decks ?? 0) || a.name.localeCompare(b.name),
  );
}

export default function ArchPicker({ id, archetypes, current, onPick }: { id: string; archetypes: Arch[]; current: string | null; onPick: (slug: string) => void }) {
  const listId = useId();
  const name = archetypes.find((a) => a.slug === current)?.name ?? "";
  const [text, setText] = useState<string | null>(null); // what is typed, while typing
  const order = pickerOrder(archetypes, current);
  const pick = (v: string) => {
    setText(v);
    const t = v.trim().toLowerCase();
    if (t === NONE.toLowerCase()) {
      setText(null);
      if (current) onPick("");
      return;
    }
    const a = archetypes.find((x) => x.name.toLowerCase() === t);
    if (a) {
      setText(null);
      if (a.slug !== current) onPick(a.slug);
    }
  };
  return (
    <>
      <label className="sr-only" htmlFor={id}>
        Archetype to compare with
      </label>
      <input
        id={id}
        type="text"
        list={listId}
        autoComplete="off"
        spellCheck={false}
        placeholder="Find an archetype…"
        className="select min-h-11 w-full max-w-[16rem] max-md:text-[16px]"
        value={text ?? name}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => pick(e.target.value)}
        onBlur={() => setText(null)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setText(null);
            e.currentTarget.blur();
          }
        }}
      />
      <datalist id={listId}>
        {current && <option value={NONE} />}
        {order.map((a) => (
          <option key={a.slug} value={a.name} label={a.decks ? `${a.decks.toLocaleString("en")} decks` : undefined} />
        ))}
      </datalist>
    </>
  );
}
