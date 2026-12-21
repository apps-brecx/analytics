"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Select, type Option } from "@/components/ui/Select";
import { markNav } from "@/components/shell/RouteBusy";
import { ModelPick } from "@/components/ui/ModelPick";

/**
 * The controls in a Home ad section's title bar: level (Ads / Ad sets / Campaigns), and what best/worst are ranked by
 * and the model its sales and ROAS use. Each choice is kept in the address (`meta_level`, `meta_model`, `meta_rank`...), so it
 * survives a reload and only redraws this page. A choice equal to its default is left out of the address.
 */
export function AdsControls({ platform, levels, level, model, headerModel, ranks, rank }: {
  platform: string; levels: [string, string][]; level: string; model: string; headerModel: string; ranks: Option[]; rank: string;
}) {
  const router = useRouter(), path = usePathname(), sp = useSearchParams();
  const set = (key: string, value: string, dflt: string) => {
    const p = new URLSearchParams(sp.toString());
    if (value === dflt) p.delete(`${platform}_${key}`); else p.set(`${platform}_${key}`, value);
    const q = p.toString();
    markNav();
    router.push(`${path}${q ? `?${q}` : ""}`, { scroll: false });
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {levels.length > 1 && (
        <div className="seg" role="radiogroup" aria-label="Show">
          {levels.map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={v === level} className={v === level ? "on" : ""} onClick={() => v !== level && set("level", v, levels[0][0])}>{label}</button>
          ))}
        </div>
      )}
      <ModelPick value={model} param={`${platform}_model`} dflt={headerModel} />
      <Select ariaLabel="Rank best and worst by" prefix="Rank by" options={ranks} value={rank} onChange={(v) => set("rank", v, "roas")} wide />
    </div>
  );
}
