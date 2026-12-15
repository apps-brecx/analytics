import Link from "next/link";
import { Panel } from "@/components/Panel";
import { worthALook } from "@/lib/worth";

/** Home's "Worth a look": the few unusual days and website leaks to check first, each linking to where to dig in. */
export async function WorthPanel({ keep }: { keep: string }) {
  const items = await worthALook(5);
  return (
    <Panel title="Worth a look" className="h-full" right={<Link className="link font-medium" href={`/insights${keep}`}>All alerts</Link>}
      infoText="Days in the last two weeks when a number moved far from its usual level (checked every night against the 28 days before), then the biggest drop-off spots on the website over the last 7 days.">
      {items.length ? (
        <ul className="divide-y divide-[var(--grid)]">
          {items.map((it, i) => (
            <li key={i}>
              <Link href={`${it.href}${keep}`} className="flex gap-2.5 px-3.5 py-2.5 hover:bg-[var(--surface-2)]">
                <span aria-hidden className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: it.good ? "var(--st-good)" : it.kind === "alert" ? "var(--st-critical)" : "var(--st-warn)" }} />
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium leading-snug">{it.title}</span>
                  <span className="muted block text-xs">{it.good ? "Good news · " : ""}{it.detail}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="muted px-3.5 py-3 text-sm">Nothing unusual in the last two weeks.</p>}
    </Panel>
  );
}

export function WorthSkeleton() {
  return (
    <Panel title="Worth a look" className="h-full">
      <p className="muted px-3.5 py-3 text-sm">Checking…</p>
    </Panel>
  );
}
