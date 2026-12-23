import { SelectGuard } from "@/components/url/SelectGuard";
import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "./globals.css";
import "./phone.css";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { RouteBusy } from "@/components/shell/RouteBusy";
import { AppHelper, CATCH_OFFER } from "@/components/shell/InstallApp";
import { TableSort } from "@/components/ui/TableSort";
import { currentUser, safeNext, signinRequired } from "@/lib/users";

export const metadata: Metadata = { title: "Syruvia Analytics", robots: { index: false, follow: false }, appleWebApp: { capable: true, title: "Syruvia", statusBarStyle: "default" }, formatDetection: { telephone: false } };
/** The phone's status bar takes the colour of the top bar, and the page may use the space beside a notch (phone.css keeps clear of it). */
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: [{ media: "(prefers-color-scheme: light)", color: "#ffffff" }, { media: "(prefers-color-scheme: dark)", color: "#161b22" }] };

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
        <script dangerouslySetInnerHTML={{ __html: CATCH_OFFER }} />
        <Suspense fallback={null}><RouteBusy /></Suspense>
        {children}
        <ChatPanel />
        <SelectGuard />
        <TableSort />
        <AppHelper />
      </body>
    </html>
  );
}
