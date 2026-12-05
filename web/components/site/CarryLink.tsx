"use client";

// A link to another section that carries the filters this tab is looking at (range, platform, size, top 8, region,
// rules: components/PrefsScope.tsx keeps them per tab, lib/prefs.ts adds them), so moving around the site keeps them.
// Server-rendered as the plain link (crawlers see one URL per page); the filters are added after mount.
//
//   <CarryLink href="/archetypes" format="premodern" className="link">Archetypes</CarryLink>
//
// A link that sets its own filters keeps them; `carry={false}` renders a plain link (pages without a filter bar).
import Link from "next/link";
import type { ComponentProps } from "react";
import { useCarried } from "@/components/PrefsScope";
import type { GameFormat } from "@/lib/formats";
import { contextGroup, withCarried } from "@/lib/prefs";
import { withQuery } from "@/lib/routes";

type Props = Omit<ComponentProps<typeof Link>, "href"> & { href: string; format: GameFormat; carry?: boolean };

export default function CarryLink({ href, format, carry = true, ...rest }: Props) {
  const carried = useCarried(contextGroup(format));
  // Old School links say so: the format comes from the URL, not from a cookie a link once set (lib/request-mode.ts).
  const hashAt = href.indexOf("#");
  const own = format !== "oldschool" ? href : hashAt < 0 ? withQuery(href, { format: "oldschool" }) : `${withQuery(href.slice(0, hashAt), { format: "oldschool" })}${href.slice(hashAt)}`;
  return <Link prefetch={false} {...rest} href={carry ? withCarried(own, carried) : own} />;
}
