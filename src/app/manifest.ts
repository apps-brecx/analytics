import type { MetadataRoute } from "next";

// What a phone or computer needs to install the dashboard as an app: its name, icon and colours, and that it opens in
// its own window without the browser's bars. iPhones take the icon from app/apple-icon.png instead.
export default function manifest(): MetadataRoute.Manifest {
  const shot = (name: string, label: string) => ({ src: `/app/${name}.jpg`, sizes: "780x1560", type: "image/jpeg", form_factor: "narrow" as const, label });
  return {
    id: "/",
    name: "Syruvia Analytics",
    short_name: "Syruvia",
    description: "Sales, profit, ads and live visitors for the store.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#030a30",
    theme_color: "#ffffff",
    categories: ["business"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      // Full to the edges, so Android can cut its own shape (circle, squircle) out of it.
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Press and hold the icon to open one of these straight away.
    shortcuts: [
      { name: "Live now", url: "/live" },
      { name: "Orders", url: "/orders" },
      { name: "Profit", url: "/profit" },
      { name: "Recordings", url: "/site/sessions" },
    ],
    // Shown in the phone's install window (sample numbers).
    screenshots: [shot("home", "Sales, ad spend and profit"), shot("live", "Who is on the store right now"), shot("orders", "Every order")],
  };
}
