import { PageHead } from "@/components/ui/PageHead";
import { Shell } from "@/components/Shell";
import { OrdersBoard } from "@/components/orders/OrdersBoard";
import { getFilters, qs } from "@/lib/filters";
import { ownerState } from "@/lib/connect/owner";
import { ORDERS_PAGE_LIMIT, ordersForPage } from "@/lib/orders-page";
import { storeAgg } from "@/lib/metrics";
import { fmtRange } from "@/lib/days";
import { NO_FILTER } from "@/lib/order-list";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

export default async function OrdersPage({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const { isOwner } = await ownerState();
  const [{ rows, codes, capped }, a, c] = await Promise.all([
    ordersForPage(f.range, f.channels, f.model, f.window, isOwner, { searches: true }), storeAgg(f.range, f.channels),
    f.compareRange ? storeAgg(f.compareRange, f.channels) : Promise.resolve(null),
  ]);
  // From the Discounts page: only the orders that used this code or promotion (a code can be spelled in more than one case).
  const promos = [searchParams.promo ?? []].flat().slice(0, 20);
  // Home's figures for the same dates and channels, so the two pages show the same headline numbers (and the same comparison).
  const figs = (x: typeof a) => ({ orders: x.orders, total: x.totalSales, aov: x.paidOrders ? x.netSales / x.paidOrders : 0, unitsPerOrder: x.orders ? x.units / x.orders : 0, newCustomers: x.newCustomers, units: x.units });
  const store = figs(a);
  const prev = c && f.compareRange ? { ...figs(c), label: fmtRange(f.compareRange) } : null;
  return (
    <Shell path="/orders" sp={searchParams}>
      <PageHead title="Orders" />
      {capped && <p className="muted text-sm">Showing the newest {ORDERS_PAGE_LIMIT.toLocaleString()} orders. Pick fewer days to see them all.</p>}
      <OrdersBoard rows={rows} codes={codes} keep={qs(f)} multiDay={f.range.from !== f.range.to} store={store} prev={prev}
        initial={promos.length ? { ...NO_FILTER, promos } : undefined} />
    </Shell>
  );
}
