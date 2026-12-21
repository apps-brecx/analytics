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
 * The attribution model, chosen right in a table's column heading: shows the model the column's numbers use
 * ("Our model ▾") and opens the model list on click. Picking one redraws the page with it.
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
    <span className="th-model" data-nosort="">
      <Select ariaLabel="Attribution model for this column" options={OPTIONS} value={value} onChange={pick} wide className="th-model-btn" display={SHORT[value as Model] ?? value} />
    </span>
  );
}

/**
 * A heading row above a table's column headings that spans the columns worked out by the attribution model:
 * "Credited by [Our model ▾]". `before` and `after` are how many columns sit to its left and right.
 */
export function ModelHeadRow({ before, span, after = 0, value, param, dflt, label = "Credited by" }: { before: number; span: number; after?: number; value: string; param?: string; dflt?: string; label?: string }) {
  return (
    <tr className="th-group-row">
      {before > 0 && <th colSpan={before} aria-hidden />}
      <th colSpan={span} className="th-group"><span className="th-group-label">{label}</span><ModelPick value={value} param={param} dflt={dflt} /></th>
      {after > 0 && <th colSpan={after} aria-hidden />}
    </tr>
  );
}
