import type { Metadata, Viewport } from "next";
import { Geist, Noto_Sans_Sinhala, Noto_Sans_Tamil, Orbitron } from "next/font/google";
import "./globals.css";

// Fonts are downloaded at build time and served locally, so tablets need no internet access.
const geist = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const tamil = Noto_Sans_Tamil({ variable: "--font-tamil", subsets: ["tamil"] });
const sinhala = Noto_Sans_Sinhala({ variable: "--font-sinhala", subsets: ["sinhala"] });
const orbitron = Orbitron({ variable: "--font-orbitron", subsets: ["latin"], weight: ["500"] });

export const metadata: Metadata = {
  title: "Robot Eye Assistant",
  description: "Multilingual voice assistant — Tamil, English, Sinhala",
  appleWebApp: { capable: true, title: "Robot Eye", statusBarStyle: "black-translucent" },
  // Static file (public/manifest.webmanifest) so the app can also be built as plain files for HTTPS serving.
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  themeColor: "#030712",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geist.variable} ${tamil.variable} ${sinhala.variable} ${orbitron.variable} h-full antialiased`}>
      <body className="min-h-full bg-[#030712]">{children}</body>
    </html>
  );
}
