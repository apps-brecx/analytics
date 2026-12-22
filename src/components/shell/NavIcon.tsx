/** Small line icons for the side menu. Drawn here so the app needs no icon package. */
const PATHS: Record<string, React.ReactNode> = {
  home: <path d="M2 7.5L8 2.5l6 5M3.5 6.5v7h9v-7M6.5 13.5v-4h3v4" />,
  website: <><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><path d="M1.5 6h13" /></>,
  sales: <path d="M8 1v14M11 4H6.5a2 2 0 000 4h3a2 2 0 010 4H5" />,
  star: <path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" />,
  menu: <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />,
  summary: <path d="M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z" />,
  live: <><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="2" /></>,
  attribution: <path d="M2 8h4l3-4h5M6 8l3 4h5" />,
  channels: <><path d="M2.5 6.5v3h2l5 3v-9l-5 3z" /><path d="M11.8 6.2c.8.9.8 2.7 0 3.6" /></>,
  journeys: <path d="M2 12c3 0 3-8 6-8s3 8 6 8" />,
  site: <path d="M1 8h3l2-5 3 10 2-5h4" />,
  recordings: <><rect x="1.5" y="3" width="13" height="10" rx="1.5" /><path d="M6.5 6v4l3.5-2z" /></>,
  insights: <path d="M3 13V7M8 13V3M13 13V9" />,
  products: <path d="M2 5l6-3 6 3v6l-6 3-6-3zM2 5l6 3 6-3M8 8v6" />,
  customers: <><circle cx="8" cy="5" r="3" /><path d="M2 14c0-3 3-5 6-5s6 2 6 5" /></>,
  creative: <path d="M2 3h12v10H2zM2 11l4-4 3 3 2-2 3 3" />,
  email: <path d="M2 4h12v8H2zM2 4l6 5 6-5" />,
  costs: <path d="M8 1v14M11 4H6.5a2 2 0 000 4h3a2 2 0 010 4H5" />,
  health: <><circle cx="8" cy="8" r="6" /><path d="M5 8l2 2 4-4" /></>,
  tracking: <><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="2.5" /><path d="M8 1v2M8 13v2M1 8h2M13 8h2" /></>,
  connections: <path d="M6 10l4-4M5 7L3.5 8.5a2.1 2.1 0 003 3L8 10M11 9l1.5-1.5a2.1 2.1 0 00-3-3L8 6" />,
  signals: <><circle cx="8" cy="9" r="1.3" /><path d="M8 10.3V15M5.2 6.6a4 4 0 015.6 0M3 4.4a7 7 0 0110 0" /></>,
  settings: <><path d="M2 5h7M13 5h1M2 11h1M7 11h7" /><circle cx="11" cy="5" r="2" /><circle cx="5" cy="11" r="2" /></>,
  orders: <path d="M3.5 1.5h9v13l-1.8-1.2-1.7 1.2-1.5-1.2-1.5 1.2-1.7-1.2-1.8 1.2zM6 5h4M6 8h4M6 11h2" />,
  reports: <path d="M2.5 13.5h11M4 11V8M7 11V4.5M10 11V6.5M13 11V3" />,
  lists: <path d="M5.5 4h8.5M5.5 8h8.5M5.5 12h8.5M2 4h.01M2 8h.01M2 12h.01" />,
  ask: <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" />,
  pick: <><circle cx="8" cy="8" r="4.5" /><path d="M8 1v3M8 12v3M1 8h3M12 8h3" /></>,
  analyze: <><circle cx="7" cy="7" r="5" /><path d="M10.6 10.6L14.5 14.5M4.2 7.2h1.3l1-1.9 1.5 3.6 1-1.7h.9" /></>,
  edit: <path d="M10.5 2.5l3 3L6 13H3v-3z M9 4l3 3" />,
  sidebar: <><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><path d="M6 2.5v11" /></>,
};

export function NavIcon({ name, size = 16 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
      {PATHS[name]}
    </svg>
  );
}
