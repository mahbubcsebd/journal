import type { MetadataRoute } from "next";
import { withBase } from "@/lib/base-path";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Journal — Trading journal",
    short_name: "Journal",
    description: "Exness MT5 trading journal: P&L calendar, analytics, journaling and AI insights.",
    start_url: withBase("/dashboard"),
    scope: withBase("/"),
    display: "standalone",
    orientation: "portrait-primary",
    background_color: "#0f1014",
    theme_color: "#0f1014",
    categories: ["finance", "productivity"],
    icons: [
      { src: withBase("/icons/icon-192.png"), sizes: "192x192", type: "image/png" },
      { src: withBase("/icons/icon-512.png"), sizes: "512x512", type: "image/png" },
      { src: withBase("/icons/icon-maskable-512.png"), sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Calendar", url: withBase("/calendar"), icons: [{ src: withBase("/icons/icon-192.png"), sizes: "192x192" }] },
      { name: "Add a trade", url: withBase("/trades/new"), icons: [{ src: withBase("/icons/icon-192.png"), sizes: "192x192" }] },
      { name: "Today's journal", url: withBase("/journal"), icons: [{ src: withBase("/icons/icon-192.png"), sizes: "192x192" }] },
    ],
  };
}
