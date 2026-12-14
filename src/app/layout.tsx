import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./globals.css";
import { ChatPanel } from "@/components/chat/ChatPanel";

export const metadata: Metadata = { title: "Syruvia Analytics", robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <ChatPanel />
      </body>
    </html>
  );
}
