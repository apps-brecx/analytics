// Read-only checks of what each platform is ready for and how it is set up today.
// Nothing here changes anything in Meta or Google. The result is shown on the Ad signals page.
import { prisma } from "../db";
import { DM_SCOPE, gaql, googleScopes, googleSession } from "./google";
import { getConfig } from "./config";
import { metaPermissions, metaTerms, metaToken } from "./meta";

export type GoogleAction = { id: string; name: string; type: string; origin: string; status: string; category: string; primary: boolean; inConversions: boolean; counting: string; conv30: number; value30: number };
export type CheckResult = {
  at: string;
  meta: { ok: boolean; error?: string; permissions?: string[]; canManage?: boolean; accounts?: { id: string; name: string; termsAccepted: boolean }[] };
  google: { ok: boolean; error?: string; canUpload?: boolean; accounts?: { id: string; actions: GoogleAction[]; customerDataTerms?: boolean; trackingStatus?: string; lists?: { id: string; name: string; type: string }[]; error?: string }[] };
};

export async function checkMeta(): Promise<CheckResult["meta"]> {
  try {
    const c = await metaToken();
    const permissions = await metaPermissions(c.token);
    const cfg = await getConfig();
    const ids = cfg.metaAccounts.length ? cfg.metaAccounts : c.accounts;
    const accounts = [];
    for (const id of ids) {
      try { const t = await metaTerms(c.token, id); accounts.push({ id, name: t.name, termsAccepted: t.accepted }); }
      catch (e) { accounts.push({ id, name: `${id} (${(e as Error).message})`, termsAccepted: false }); }
    }
    return { ok: true, permissions, canManage: permissions.includes("ads_management"), accounts };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function checkGoogle(): Promise<CheckResult["google"]> {
  try {
    const { c, token } = await googleSession();
    const scopes = await googleScopes(token);
    const accounts: NonNullable<CheckResult["google"]["accounts"]> = [];
    for (const cid of c.customerIds) {
      try {
        const rows = await gaql(c, token, cid, `SELECT conversion_action.id, conversion_action.name, conversion_action.type, conversion_action.origin, conversion_action.status,
          conversion_action.category, conversion_action.primary_for_goal, conversion_action.include_in_conversions_metric, conversion_action.counting_type
          FROM conversion_action WHERE conversion_action.status != 'REMOVED'`);
        const stats = await gaql(c, token, cid, `SELECT segments.conversion_action, metrics.all_conversions, metrics.all_conversions_value FROM customer WHERE segments.date DURING LAST_30_DAYS`).catch(() => []);
        const by = new Map<string, { n: number; v: number }>();
        for (const s of stats) {
          const id = String(s.segments.conversionAction ?? "").split("/").pop() ?? "";
          const cur = by.get(id) ?? { n: 0, v: 0 };
          cur.n += Number(s.metrics.allConversions ?? 0); cur.v += Number(s.metrics.allConversionsValue ?? 0);
          by.set(id, cur);
        }
        const actions: GoogleAction[] = rows.map((r) => {
          const a = r.conversionAction as Record<string, unknown>;
          const id = String(a.id);
          return { id, name: String(a.name ?? ""), type: String(a.type ?? ""), origin: String(a.origin ?? ""), status: String(a.status ?? ""), category: String(a.category ?? ""),
            primary: Boolean(a.primaryForGoal), inConversions: Boolean(a.includeInConversionsMetric), counting: String(a.countingType ?? ""),
            conv30: Math.round((by.get(id)?.n ?? 0) * 100) / 100, value30: Math.round((by.get(id)?.v ?? 0) * 100) / 100 };
        }).sort((x, y) => y.conv30 - x.conv30);
        const cust = await gaql(c, token, cid, `SELECT customer.conversion_tracking_setting.accepted_customer_data_terms, customer.conversion_tracking_setting.conversion_tracking_status FROM customer`).catch(() => []);
        const cts = (cust[0]?.customer as Record<string, Record<string, unknown>> | undefined)?.conversionTrackingSetting;
        const lists = await gaql(c, token, cid, `SELECT user_list.id, user_list.name, user_list.type FROM user_list WHERE user_list.type = 'CRM_BASED'`).catch(() => []);
        accounts.push({ id: cid, actions, customerDataTerms: Boolean(cts?.acceptedCustomerDataTerms), trackingStatus: cts?.conversionTrackingStatus ? String(cts.conversionTrackingStatus) : undefined,
          lists: lists.map((l) => { const u = l.userList as Record<string, unknown>; return { id: String(u.id), name: String(u.name), type: String(u.type) }; }) });
      } catch (e) { accounts.push({ id: cid, actions: [], error: (e as Error).message }); }
    }
    return { ok: true, canUpload: scopes.includes(DM_SCOPE), accounts };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function runChecks(): Promise<CheckResult> {
  const r: CheckResult = { at: new Date().toISOString(), meta: await checkMeta(), google: await checkGoogle() };
  await prisma.setting.upsert({ where: { key: "ad_signals_check" }, create: { key: "ad_signals_check", value: r as object }, update: { value: r as object } });
  return r;
}
