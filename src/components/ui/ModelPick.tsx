"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Select } from "./Select";
import { markNav } from "@/components/shell/RouteBusy";
import { ALL_MODELS, MODEL_HELP, MODEL_LABELS, type Model } from "@/lib/attribution";

/** Short model names for inside a column heading. */
const SHORT: Record<Model, string> = {
  house: "Our model", markov: "Data-driven", first_click: "First click", last_click: "Last click", last_non_direct: "Last non-direct",
  linear: "Linear", linear_paid: "Linear paid", time_decay: "Time decay", position: "Position based", triple: "Triple",
};
const OPTIONS = ALL_MODELS.map((m) => ({ value: m, label: MODEL_LABELS[m], tip: MODEL_HELP[m] }));

/** The event the header's filter bar listens for, so a model picked in a table changes the page the same way as the header. */
export const FILTERS_EVENT = "filters:go";

/**
 * The attribution model for one table, as a "Model: Our model ▾" dropdown at the right of the table's title bar (the way
 * Triple Whale places it: one control in the table's toolbar, plain column names). Picking one redraws the page with it.
 *
 * With no `param` it changes the page's model (the same one as the header's "Model" filter, so every table and card on
 * the page follows). With `param` it changes only that address key (e.g. a Home ad section's own `meta_model`), and a
 * choice equal to `dflt` is left out of the address.
 */
export function ModelPick({ value, param, dflt }: { value: string; param?: string; dflt?: string }) {
  const router = useRouter(), path = usePathname(), sp = useSearchParams();
  const pick = (v: string) => {
    if (!param) {
      window.dispatchEvent(new CustomEvent(FILTERS_EVENT, { detail: { model: v } }));
      return;
    }
    const p = new URLSearchParams(sp.toString());
    if (v === dflt) p.delete(param); else p.set(param, v);
    const q = p.toString();
    markNav();
    router.push(`${path}${q ? `?${q}` : ""}`, { scroll: false });
  };
  return (
    <Select ariaLabel="Attribution model for this table" prefix="Model" options={OPTIONS} value={value} onChange={pick} wide display={SHORT[value as Model] ?? value} />
  );
}

