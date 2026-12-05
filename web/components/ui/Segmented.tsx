import Link from "next/link";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";

/**
 * The site's one segmented control: a row of options in a single outlined box, the active one ink-filled
 * (paper text), the others ink-2 on surface.
 *
 *   <Segmented label="Platform" options={[{ label: "All", href: "/?…", active: true }, …]} />          links (default)
 *   <Segmented as="a" label="Format" size="touch" options={…} />                                        plain <a>: a full page load
 *   <Segmented as="button" label="Add to" size="lg" options={[{ label: "Main deck", active, onClick }, …]} />
 *   <Segmented layout="rich" landmark label="Budget" options={[{ key, label: (active) => <…/>, href, active }]} />
 *   <Segmented as="tab" label="Checks" options={[{ label: "Stats", id: "t-stats", controls: "p-stats", active, onClick }, …]} />
 *
 * Links (instant, work without JS, the state stays in the URL) are Next links without prefetch that keep the
 * scroll position (`scroll` to scroll like a normal link); the active one gets aria-current="true". Buttons
 * (client state, from a client component) get aria-pressed. Tabs (`as="tab"`, buttons that switch a panel the
 * caller renders with role="tabpanel" and aria-labelledby the active tab's `id`): a tablist, role="tab" and
 * aria-selected, one Tab stop (the active tab) and the arrow keys, Home and End to move and pick. `layout="rich"`: equal-width cells over the whole
 * width with a label that may be any content (a function gets whether the option is active), in a <nav> when
 * `landmark`. Why one component: the four hand-rolled copies had drifted in padding, borders and hover.
 */
export interface SegmentOption {
  label: ReactNode | ((active: boolean) => ReactNode);
  /** React key when the label is not a string. */
  key?: string;
  active: boolean;
  href?: string;
  onClick?: () => void;
  title?: string;
  "aria-label"?: string;
  /** Tabs: the tab's id (the panel's aria-labelledby) and the panel it controls. */
  id?: string;
  controls?: string;
}

/** Arrow keys, Home and End in a tablist: focus and pick the next tab (automatic activation, the panels are cheap). */
function tabKeys(e: KeyboardEvent<HTMLDivElement>) {
  const tabs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const i = tabs.indexOf(document.activeElement as HTMLButtonElement);
  if (i < 0) return;
  const n = tabs.length;
  const to = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  tabs[to].focus();
  tabs[to].click();
}

const SIZE = {
  sm: "min-h-10 px-2 text-[13px] md:min-h-0 md:h-8",
  md: "min-h-11 px-2.5 text-ui md:min-h-0 md:h-9",
  roomy: "min-h-11 px-3 text-ui md:min-h-0 md:h-9", // the archetype page's evolution controls
  touch: "min-h-11 px-3 text-ui md:min-h-9", // the header's format switch
  lg: "min-h-11 px-3 text-ui", // beside a 44 px field
} as const;

export default function Segmented({
  label,
  options,
  size = "md",
  as = "link",
  layout = "row",
  landmark = false,
  scroll = false,
  className = "",
}: {
  label: string;
  options: SegmentOption[];
  size?: keyof typeof SIZE;
  as?: "link" | "a" | "button" | "tab";
  layout?: "row" | "rich";
  landmark?: boolean;
  scroll?: boolean;
  className?: string;
}) {
  const rich = layout === "rich";
  const box = rich
    ? `grid rounded-lg border border-control bg-surface ${className}`
    : `inline-flex shrink-0 rounded-lg border border-control bg-surface ${className}`;
  const style: CSSProperties | undefined = rich ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` } : undefined;
  const items = options.map((o, i) => {
    const content = typeof o.label === "function" ? o.label(o.active) : o.label;
    const key = o.key ?? (typeof o.label === "string" ? o.label : String(i));
    const cls = rich
      ? `grid min-h-16 content-center justify-items-center gap-1 border-l border-line px-0.5 py-2.5 text-center first:rounded-l-[3px] first:border-l-0 last:rounded-r-[3px] focus-visible:relative focus-visible:z-10 ${
          o.active ? "bg-ink text-bg" : "text-ink hover:bg-sunken"
        }`
      : `flex items-center border-l border-line whitespace-nowrap first:rounded-l-[3px] first:border-l-0 last:rounded-r-[3px] focus-visible:relative focus-visible:z-10 ${SIZE[size]} ${
          o.active ? "bg-ink font-semibold text-bg" : "text-ink-2 hover:bg-sunken hover:text-ink"
        }`;
    const common = { title: o.title, "aria-label": o["aria-label"], className: cls };
    if (as === "tab")
      return (
        <button
          key={key}
          type="button"
          role="tab"
          id={o.id}
          aria-controls={o.controls}
          aria-selected={o.active}
          tabIndex={o.active ? 0 : -1}
          onClick={o.onClick}
          {...common}
        >
          {content}
        </button>
      );
    if (as === "button")
      return (
        <button key={key} type="button" aria-pressed={o.active} onClick={o.onClick} {...common}>
          {content}
        </button>
      );
    const current = o.active ? ("true" as const) : undefined;
    if (as === "a")
      return (
        <a key={key} href={o.href} aria-current={current} onClick={o.onClick} {...common}>
          {content}
        </a>
      );
    return (
      <Link key={key} href={o.href ?? ""} prefetch={false} scroll={scroll} aria-current={current} {...common}>
        {content}
      </Link>
    );
  });
  if (as === "tab")
    return (
      <div role="tablist" aria-label={label} className={box} style={style} onKeyDown={tabKeys}>
        {items}
      </div>
    );
  return landmark ? (
    <nav aria-label={label} className={box} style={style}>
      {items}
    </nav>
  ) : (
    <div role="group" aria-label={label} className={box} style={style}>
      {items}
    </div>
  );
}
