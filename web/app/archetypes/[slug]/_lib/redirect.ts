// The archetype page used to have tabs (overview, lists, cards, sideboard). They are sections
// of one page now; old tab URLs redirect there, keeping their query string.
import { redirectTo } from "@/lib/redirect";

export function tabRedirect(tab: "overview" | "lists" | "cards" | "sideboard") {
  return async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const params = new URL(req.url).searchParams;
    if (tab === "sideboard") params.set("evo", "side");
    const q = params.toString();
    return redirectTo(`/archetypes/${encodeURIComponent(slug)}${q ? `?${q}` : ""}${tab === "lists" ? "#results" : ""}`);
  };
}
