// /table#<list>: a decklist to read at the table (components/table/TableView.tsx). The list is the link's fragment
// (lib/table-view.ts), so the page is the same for every list and every visitor: the server's page cache keeps one
// rendering, and the service worker (public/sw.js) keeps it for offline use. Not indexed: it holds no list itself.
import type { Metadata } from "next";
import TableView from "@/components/table/TableView";

export const metadata: Metadata = {
  title: "Table view",
  description: "A decklist in large type to read at the table: copies and names by card type, the sideboard beside them, no prices.",
  robots: { index: false, follow: false },
};

export default function TablePage() {
  return <TableView />;
}
