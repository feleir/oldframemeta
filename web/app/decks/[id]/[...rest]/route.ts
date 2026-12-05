// /decks/<id>/dek and /decks/<id>/compare (removed) go to the deck's page.
import { redirectTo } from "@/lib/redirect";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const id = Number((await ctx.params).id);
  const search = new URL(req.url).search;
  return Number.isSafeInteger(id) && id > 0 ? redirectTo(`/decks/${id}${search}`, 308) : redirectTo("/", 307);
}
