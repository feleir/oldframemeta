// Data for one event's page (/events/[id]) and its share image: the event, its twins and its standings.
import { notFound, permanentRedirect, redirect } from "next/navigation";
import { cache } from "react";
import { allIn } from "@/lib/db";
import { type GameFormat } from "@/lib/formats";
import { currentCurrency, currentFormat } from "@/lib/mode";
import { eventDetail, eventStandings } from "@/lib/queries";
import { eventPath } from "@/lib/routes";

/** One load per request (metadata, page and share image). An id unknown here but known in the other format opens there. */
export const loadEvent = cache(async (idText: string) => {
  const id = Number(idText);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  const format = await currentFormat();
  const event = await eventDetail(id, format);
  if (!event) {
    const other: GameFormat = format === "oldschool" ? "premodern" : "oldschool";
    const there = await allIn<{ id: number }>(other, "SELECT id FROM events WHERE id = ?", [id]).catch(() => []);
    if (there.length) redirect(`/events/${id}?format=${other}`);
    notFound();
  }
  if (event.same_as !== null) permanentRedirect(eventPath(event.same_as, format));
  const currency = await currentCurrency();
  const decks = await eventStandings(id, currency);
  return { event, decks, format, currency };
});
