// /manifest.webmanifest: lets phones add the site to the home screen as an app (standalone, no browser bar).
// No service worker yet, so nothing works offline; the manifest only names the app, its icons and colours.
// Both colours are the light theme's paper (--bg in app/globals.css), as the layout's theme-color is: the
// splash screen and the status bar match the page. The icons are PNG renders of app/icon.svg (public/icons;
// app/apple-icon.png stays the iOS one). Static: Next renders it at build time.
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Old Frame Meta",
    short_name: "Old Frame",
    description: "What is winning in Premodern and Old School Magic: archetype shares, how lists change, and what decks cost.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f5f1e8",
    theme_color: "#f5f1e8",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
    ],
  };
}
