import type { MetadataRoute } from "next";

/** Lets the desk be installed to a phone home screen and open full screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "SMC Desk",
    short_name: "SMC Desk",
    description: "Live order blocks, liquidity and structure for gold and forex.",
    start_url: "/",
    display: "standalone",
    background_color: "#0f1c24",
    theme_color: "#0f1c24",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
