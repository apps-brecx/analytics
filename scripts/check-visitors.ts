// Check that every number on the Visitors page equals the list you get by clicking it.
// Usage: npx tsx scripts/check-visitors.ts [from] [to]
import { presetRange } from "../src/lib/tz";
import { includedChannels } from "../src/lib/site/live";
import { visitorBoard, visitorPeople, type VisitorFilters } from "../src/lib/site/visitors";

const range = process.argv[2] ? { from: process.argv[2], to: process.argv[3] ?? process.argv[2] } : presetRange("30d");
const ALL: VisitorFilters = { dev: "all", src: null, pg: null, cc: null, who: "all", st: "all" };
let bad = 0, checks = 0;
const eq = (what: string, a: number, b: number) => { checks++; if (a !== b) { bad++; console.log(`MISMATCH ${what}: shown ${a}, list ${b}`); } };
let ch: string[] = [];
const total = async (vf: VisitorFilters) => (await visitorPeople(range, vf, ch, 1, 0)).total;

(async () => {
  ch = await includedChannels();
  const starts: VisitorFilters[] = [ALL, { ...ALL, st: "checkout" }, { ...ALL, st: "left" }, { ...ALL, dev: "mobile", st: "bought" }, { ...ALL, who: "returning" }, { ...ALL, who: "customers" }];
  for (const vf of starts) {
    const b = await visitorBoard(range, vf, ch);
    const label = JSON.stringify(Object.fromEntries(Object.entries(vf).filter(([, v]) => v && v !== "all")));
    eq(`${label} people (no step)`, b.people, await total({ ...vf, st: "all" }));
    for (const s of ["product", "cart", "checkout", "bought", "left", "rage"] as const) eq(`${label} tile ${s}`, b[s], await total({ ...vf, st: s }));
    eq(`${label} customers`, b.customers, await total({ ...vf, st: "all", who: "customers" }).then((x) => (vf.who === "all" || vf.who === "customers" ? x : b.customers)));
    for (const r of b.sources.slice(0, 4)) eq(`${label} source ${r.key}`, r.n, await total({ ...vf, src: r.key }));
    for (const r of b.landings.slice(0, 4)) eq(`${label} landing ${r.key}`, r.n, await total({ ...vf, pg: r.key }));
    for (const r of b.countries.slice(0, 3)) eq(`${label} country ${r.key}`, r.n, await total({ ...vf, cc: r.key }));
    eq(`${label} phones`, b.phones, await total({ ...vf, dev: "mobile" }));
    eq(`${label} computers`, b.computers, await total({ ...vf, dev: "desktop" }));
    console.log(label || "{}", "people", b.people, "bought", b.bought);
  }
  console.log(`${checks} checks, ${bad} mismatches`);
  process.exit(bad ? 1 : 0);
})();
