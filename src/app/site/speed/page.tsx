import { redirect } from "next/navigation";

type SP = Record<string, string | string[] | undefined>;

/** Speed now lives on the Website "Problems" page; old links and bookmarks land on its Speed part. */
export default function Speed({ searchParams }: { searchParams: SP }) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(searchParams)) for (const x of Array.isArray(v) ? v : v != null ? [v] : []) q.append(k, x);
  const s = q.toString();
  redirect(`/site/friction${s ? `?${s}` : ""}#speed`);
}
