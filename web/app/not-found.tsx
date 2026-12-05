// 404: a short note in the page's own voice, with the ways back (the header's search finds cards and archetypes).
import type { Metadata } from "next";
import Link from "next/link";
import { Arrow } from "@/components/ui/Glyph";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <div className="measure py-16">
      <p className="kicker">404 · Not found</p>
      <h1 className="mt-2 text-[32px] leading-[1.1] tracking-[-0.015em] md:text-[40px]">This page is not in the almanac</h1>
      <p className="mt-3 text-[17px] leading-[1.55] text-ink-2">
        The address may be mistyped, or the page has moved. Search at the top of the page finds any card or archetype.
      </p>
      <p className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3">
        <Link href="/" className="btn btn-primary">
          Back to the metagame <Arrow />
        </Link>
        <Link href="/archetypes" className="link text-[15px]">
          Archetypes
        </Link>
        <Link href="/events" className="link text-[15px]">
          Events
        </Link>
        <Link href="/cards" className="link text-[15px]">
          Cards
        </Link>
        <Link href="/about" className="link text-[15px]">
          About this site
        </Link>
      </p>
    </div>
  );
}
