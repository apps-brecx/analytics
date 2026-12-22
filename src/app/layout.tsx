import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./globals.css";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { RouteBusy } from "@/components/shell/RouteBusy";
import { TableSort } from "@/components/ui/TableSort";
import { currentUser, safeNext, signinRequired } from "@/lib/users";

export const metadata: Metadata = { title: "Syruvia Analytics", robots: { index: false, follow: false } };

/** Pages a signed-out browser may open while sign-in is required. */
const OPEN = ["/signin", "/r"];

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Sign-in check before the first byte: the layout runs before any page's loading screen, so a signed-out
  // browser gets a plain redirect and never sees the menu or a page skeleton. (Shell checks again.)
  const path = headers().get("x-sa-path") ?? "";
  const open = OPEN.some((p) => path === p || path.startsWith(`${p}?`) || path.startsWith(`${p}/`));
  if (!open) {
    const [me, required] = await Promise.all([currentUser(), signinRequired()]);
    if (required && !me) redirect(`/signin?next=${encodeURIComponent(safeNext(path || "/"))}`);
  }
  return (
    <html lang="en">
      <body>
        <Suspense fallback={null}><RouteBusy /></Suspense>
        {children}
        <ChatPanel />
        <TableSort />
      </body>
    </html>
  );
}
