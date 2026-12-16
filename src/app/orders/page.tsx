import { Shell } from "@/components/Shell";
import { OrdersBoard } from "@/components/orders/OrdersBoard";
import { getFilters, qs } from "@/lib/filters";
import { ownerState } from "@/lib/connect/owner";
import { ORDERS_PAGE_LIMIT, ordersForPage } from "@/lib/orders-page";
import { storeAgg } from "@/lib/metrics";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

export default async function OrdersPage({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const { isOwner } = await ownerState();
  const [{ rows, codes, capped }, a] = await Promise.all([ordersForPage(f.range, f.channels, f.model, f.window, isOwner), storeAgg(f.range, f.channels)]);
  // Home's figures for the same dates and channels, so the two pages show the same headline numbers.
  const store = { orders: a.orders, total: a.totalSales, aov: a.paidOrders ? a.netSales / a.paidOrders : 0, unitsPerOrder: a.orders ? a.units / a.orders : 0, newCustomers: a.newCustomers, units: a.units };
  return (
    <Shell path="/orders" sp={searchParams}>
      <h1 className="page">Orders</h1>
      {capped && <p className="muted text-sm">Showing the newest {ORDERS_PAGE_LIMIT.toLocaleString()} orders. Pick fewer days to see them all.</p>}
      <OrdersBoard rows={rows} codes={codes} keep={qs(f)} multiDay={f.range.from !== f.range.to} store={store} />
    </Shell>
  );
}
