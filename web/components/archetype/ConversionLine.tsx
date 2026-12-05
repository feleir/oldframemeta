// One line under the archetype page's ledger: its top-8 rate at events with full standings, with the
// 95% interval, the sample and the field's rate at the same events (lib/conversion.ts). Greyed with
// the n when the sample is small; nothing in a format or range without such events.
import Link from "next/link";
import { intervalText, type Conversion, type Conversions } from "@/lib/conversion";
import { pct, plural } from "@/lib/format";

const entries = (n: number) => `${n.toLocaleString("en")} ${n === 1 ? "entry" : "entries"}`;

export default function ConversionLine({ c, field }: { c: Conversion | null; field: Pick<Conversions, "events" | "entries" | "rate"> }) {
  if (!field.events || field.rate === null) return null;
  const how = (
    <Link prefetch={false} className="link" href="/methodology#conversion">
      how
    </Link>
  );
  if (!c || !c.enough)
    return (
      <p className="mt-3 text-[13.5px] text-muted">
        Top-8 rate: too few entries to say ({c ? entries(c.entries) : "none"} at the {plural(field.events, "event")} with full standings
        in this range; {how}).
      </p>
    );
  const word = c.vsField === "above" ? "above" : c.vsField === "below" ? "below" : "in line with";
  return (
    <p className="mt-3 max-w-[70ch] text-[14px] text-ink-2">
      <span className="micro mr-1.5">Top-8 rate</span>
      <b className="num text-ink">{pct(c.rate, 0)}</b>{" "}
      <span className="num">
        ({c.top8} of {entries(c.entries)}, 95% interval {intervalText(c)})
      </span>{" "}
      at the {plural(field.events, "event")} with full standings, {word} the field&apos;s <span className="num">{pct(field.rate, 0)}</span> ({how}).
    </p>
  );
}
