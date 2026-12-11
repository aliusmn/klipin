import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui";
import { SITE_URL } from "@/lib/plans";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "Klipin Studio: AI Video Clipper", template: "%s · Klipin Studio" },
  description: "Potong video panjang jadi Shorts, TikTok & Reels dengan saran AI, caption otomatis dan auto-upload.",
  applicationName: "Klipin Studio",
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0b0c0f" },
    { media: "(prefers-color-scheme: light)", color: "#f3f2ee" },
  ],
};

// Applies the saved theme before paint to avoid a flash.
const themeScript = `(function(){try{var t=localStorage.getItem('klipin-theme');if(t!=='light'){document.documentElement.classList.add('dark')}}catch(e){document.documentElement.classList.add('dark')}})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        {children}
        <Toaster />
      </body>
    </html>
  );
}
