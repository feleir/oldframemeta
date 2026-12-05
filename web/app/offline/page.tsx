// /offline: what the service worker (public/sw.js) shows for a page it has no copy of while the network is down:
// this browser's saved decks, each in table view (components/table/OfflineDecks.tsx). Not indexed.
import type { Metadata } from "next";
import OfflineDecks from "@/components/table/OfflineDecks";

export const metadata: Metadata = {
  title: "Offline",
  description: "Your saved decks, readable without a connection.",
  robots: { index: false, follow: false },
};

export default function OfflinePage() {
  return <OfflineDecks />;
}
