import type { Metadata, Viewport } from "next";
import "@fontsource-variable/schibsted-grotesk";
import "@fontsource/hind-siliguri/400.css";
import "@fontsource/hind-siliguri/500.css";
import "@fontsource/hind-siliguri/600.css";
import "@fontsource/hind-siliguri/700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "SMC Desk",
  description: "Live order blocks, liquidity and structure for gold and forex.",
  appleWebApp: { capable: true, title: "SMC Desk", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: "#0f1c24",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
