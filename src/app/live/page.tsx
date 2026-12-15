import { Shell } from "@/components/Shell";
import { LiveBoard } from "@/components/live/LiveBoard";
import { liveData } from "@/lib/site/live";
import { cached } from "@/lib/timed";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

export default async function Live({ searchParams }: { searchParams: SP }) {
  const data = await cached("live:snapshot", 4_000, () => liveData());
  return (
    <Shell path="/live" sp={searchParams}>
      <LiveBoard initial={data} />
    </Shell>
  );
}
