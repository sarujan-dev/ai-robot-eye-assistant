import type { Metadata, Viewport } from "next";
import { Noto_Sans_Sinhala, Noto_Sans_Tamil, Space_Grotesk, Space_Mono, Ubuntu } from "next/font/google";
import "./globals.css";

// Fonts are downloaded at build time and served locally, so tablets need no internet access.
// Stitch design typography: Space Grotesk (headings), Ubuntu (body), Space Mono (labels).
const grotesk = Space_Grotesk({ variable: "--font-grotesk", subsets: ["latin"], weight: ["500", "600", "700"] });
const ubuntu = Ubuntu({ variable: "--font-ubuntu", subsets: ["latin"], weight: ["400", "500"] });
const mono = Space_Mono({ variable: "--font-mono-label", subsets: ["latin"], weight: ["400", "700"] });
const tamil = Noto_Sans_Tamil({ variable: "--font-tamil", subsets: ["tamil"] });
const sinhala = Noto_Sans_Sinhala({ variable: "--font-sinhala", subsets: ["sinhala"] });

export const metadata: Metadata = {
  title: "AI Robot Assistant",
  description: "Multilingual robot voice assistant: Tamil, English, Sinhala",
  applicationName: "AI Robot Assistant",
  appleWebApp: { capable: true, title: "AI Robot", statusBarStyle: "black-translucent" },
  icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/icons/icon-192.png", sizes: "192x192" }], apple: "/icons/apple-touch-icon.png" },
  // Static file (public/manifest.webmanifest) so the app can also be built as plain files for HTTPS serving.
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  themeColor: "#080E1D",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Robot device: no accidental pinch-zoom breaking the layout.
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${grotesk.variable} ${ubuntu.variable} ${mono.variable} ${tamil.variable} ${sinhala.variable} h-full antialiased`}>
      <body className="min-h-full bg-background">{children}</body>
    </html>
  );
}
