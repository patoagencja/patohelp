import type { SupabaseClient } from "@supabase/supabase-js";
import { formatInTimeZone } from "date-fns-tz";

import { BrandingFetchError, fetchPageHtml } from "@/lib/branding/fetch";
import { safeWebsiteUrl } from "@/lib/branding/website";
import { decrypt } from "@/lib/integrations/encryption";
import { describeError } from "@/lib/integrations/errors";
import { getEventCounts, parseGa4Credentials } from "@/lib/integrations/ga4";
import { selectedGa4Properties } from "@/lib/integrations/ga4-merge";
import { isMissingTableError } from "@/lib/shop/parse";
import { writeSyncState } from "@/lib/integrations/sync-state";
import { fetchAll } from "@/lib/supabase/fetch-all";

import {
  addDays,
  assessTracking,
  cooldownLeftMin,
  metaRowPurchases,
  type AdsReading,
  type AuditResult,
  type Ga4Reading,
  type KeyEventsReading,
  type ShopReading,
  type SiteReading,
} from "./assess";
import { scanHtml } from "./detect";
import { readLastAudit, TRACKING_AUDIT_KEY } from "./store";

// "Audyt mierzenia", the server side: runs ONLY from the "Sprawdź" Server
// Action (never on page load) - it fetches the client's homepage and asks
// GA4 for one event list, both of which take seconds and hit third parties.
// Everything else is read from Supabase. Service-role reads: call it only
// with a client id the caller's guard already verified.
//
// The last result is kept in report_cache (store.ts). It is also the rate
// limit: a new check runs once the stored one is older than the viewer's
// cooldown. A per-process note covers a failed cache write and a double
// click that lands while the first check is still running.

/** Minutes between checks: clients 10; the agency fixing a tag needs to re-check sooner. */
export const AUDIT_COOLDOWN_MIN = { client: 10, agency: 1 } as const;

const WARSAW_TZ = "Europe/Warsaw";
const GA4_EVENTS_TIMEOUT_MS = 8_000;

/** Last start per client in this process (epoch ms), and checks in flight. */
const lastStart = new Map<string, number>();
const inFlight = new Map<string, Promise<AuditResult>>();

export type TrackingAuditResponse =
  | { ok: true; result: AuditResult; throttledMin: number | null; saved: boolean }
  | { ok: false; error: string };

// ---------------------------------------------------------------------------
// Reads

async function readSite(url: string | null): Promise<SiteReading> {
  if (!url) return { kind: "no-url" };
  try {
    const page = await fetchPageHtml(url);
    return { kind: "ok", url, finalUrl: page.finalUrl, truncated: page.truncated, scan: scanHtml(page.html) };
  } catch (err) {
    const message = err instanceof BrandingFetchError ? err.message : "Nie udało się połączyć ze stroną.";
    return { kind: "error", url, message };
  }
}

interface IntegrationRow {
  provider: string;
  credentials_encrypted: string | null;
  account_ids: unknown;
}

async function readIntegrations(admin: SupabaseClient, clientId: string): Promise<IntegrationRow[] | null> {
  const { data, error } = await admin
    .from("integrations")
    .select("provider, credentials_encrypted, account_ids")
    .eq("client_id", clientId);
  return error ? null : ((data ?? []) as IntegrationRow[]);
}

async function readGa4(
  admin: SupabaseClient,
  clientId: string,
  connected: boolean,
  from: string,
  today: string,
  shop: boolean
): Promise<Ga4Reading | null> {
  try {
    // Daily totals only (the snapshot rows carry a source, device or page).
    // Engagement clients: sessions only - their purchases are never read.
    // A plain string (a conditional literal trips supabase-js's select
    // parser); the rows are re-typed with overrideTypes.
    const columns: string = shop ? "date, sessions, transactions" : "date, sessions";
    const rows = await fetchAll<{ date: string; sessions: unknown; transactions?: unknown }>((lo, hi) =>
      admin
        .from("ga4_daily")
        .select(columns)
        .eq("client_id", clientId)
        .is("source_medium", null)
        .is("device_category", null)
        .is("page_path", null)
        .gte("date", from)
        .lte("date", today)
        .order("date", { ascending: true })
        .range(lo, hi)
        .overrideTypes<Array<{ date: string; sessions: unknown; transactions?: unknown }>, { merge: false }>()
    );
    const sessionsByDay: Record<string, number> = {};
    const purchasesByDay: Record<string, number> | null = shop ? {} : null;
    for (const r of rows) {
      sessionsByDay[r.date] = (sessionsByDay[r.date] ?? 0) + (Number(r.sessions) || 0);
      if (purchasesByDay) purchasesByDay[r.date] = (purchasesByDay[r.date] ?? 0) + (Number(r.transactions) || 0);
    }
    return { connected: connected || rows.length > 0, sessionsByDay, purchasesByDay };
  } catch (err) {
    console.warn(`[tracking-audit] ga4_daily of ${clientId} failed`, describeError(err));
    return null;
  }
}

interface AdRow {
  provider: string;
  date: string;
  spend_minor_units: unknown;
  clicks: unknown;
  conversions?: unknown;
  purchases?: unknown;
  purchase_source?: unknown;
  actions?: unknown;
}

async function readAds(
  admin: SupabaseClient,
  clientId: string,
  from: string,
  to: string,
  shop: boolean,
  connected: { meta: boolean; google: boolean }
): Promise<{ meta: AdsReading | null; google: AdsReading | null }> {
  try {
    // Purchases only for shops; engagement clients' rows give spend and
    // clicks, i.e. "do Meta ads run" for the pixel verdict.
    const columns: string = shop
      ? "provider, date, spend_minor_units, clicks, conversions, purchases:raw_data->purchases, purchase_source:raw_data->>purchase_source, actions:raw_data->actions"
      : "provider, date, spend_minor_units, clicks";
    const rows = await fetchAll<AdRow>((lo, hi) =>
      admin
        .from("ads_daily")
        .select(columns)
        .eq("client_id", clientId)
        .in("provider", ["meta_ads", "google_ads"])
        .gte("date", from)
        .lte("date", to)
        .order("date", { ascending: true })
        .order("provider", { ascending: true })
        .order("campaign_id", { ascending: true })
        .range(lo, hi)
        .overrideTypes<AdRow[], { merge: false }>()
    );
    const blank = (isConnected: boolean): AdsReading => ({
      connected: isConnected,
      spend: 0,
      clicks: 0,
      purchasesByDay: shop ? {} : null,
    });
    const meta = blank(connected.meta);
    const google = blank(connected.google);
    const googleConversions: Record<string, number> = {};
    let googleLabelled = false;
    for (const r of rows) {
      const target = r.provider === "meta_ads" ? meta : google;
      target.connected = true;
      target.spend += Number(r.spend_minor_units) || 0;
      target.clicks += Number(r.clicks) || 0;
      if (!shop || !target.purchasesByDay) continue;
      if (r.provider === "meta_ads") {
        target.purchasesByDay[r.date] = (target.purchasesByDay[r.date] ?? 0) + metaRowPurchases(r.purchases, r.actions);
        continue;
      }
      // Google: purchase conversions when the sync could tell them apart,
      // otherwise every primary conversion (labelled as such in the UI).
      googleConversions[r.date] = (googleConversions[r.date] ?? 0) + (Number(r.conversions) || 0);
      if (r.purchase_source === "purchase") {
        googleLabelled = true;
        target.purchasesByDay[r.date] = (target.purchasesByDay[r.date] ?? 0) + (Number(r.purchases) || 0);
      }
    }
    if (shop) {
      google.purchaseLabelled = googleLabelled;
      if (!googleLabelled) google.purchasesByDay = googleConversions;
    }
    return { meta, google };
  } catch (err) {
    console.warn(`[tracking-audit] ads_daily of ${clientId} failed`, describeError(err));
    return { meta: null, google: null };
  }
}

async function readShop(admin: SupabaseClient, clientId: string, from: string, to: string): Promise<ShopReading | null> {
  const query = (columns: string) =>
    admin.from("shop_sales_daily").select(columns).eq("client_id", clientId).gte("date", from).lte("date", to).limit(20_000);
  let res = await query("date, orders, pending_orders");
  // Databases without the pay-later columns (before ALL_RECENT_8.sql).
  if (res.error && (res.error.code === "42703" || /pending_orders/.test(res.error.message))) res = await query("date, orders");
  if (res.error) {
    // No table yet: no feed. Anything else: unknown.
    return isMissingTableError(res.error) ? { feed: "none", ordersByDay: {} } : null;
  }
  const rows = (res.data ?? []) as unknown as Array<{ date: string; orders: unknown; pending_orders?: unknown }>;
  const ordersByDay: Record<string, number> = {};
  // Placed orders: paid + pay-later still waiting for payment. GA4 and Meta
  // count an order when it is placed (the thank-you page), not when paid.
  for (const r of rows) ordersByDay[r.date] = (ordersByDay[r.date] ?? 0) + (Number(r.orders) || 0) + (Number(r.pending_orders) || 0);
  if (rows.length) return { feed: "ok", ordersByDay };
  const { data: key } = await admin.from("shop_ingest_keys").select("client_id").eq("client_id", clientId).maybeSingle();
  return { feed: key ? "silent" : "none", ordersByDay };
}

async function readKeyEvents(ga4: IntegrationRow | undefined, from: string, to: string, clientId: string): Promise<KeyEventsReading> {
  const propertyIds = ga4 ? selectedGa4Properties(ga4.account_ids) : [];
  if (!ga4?.credentials_encrypted || !propertyIds.length) return { kind: "not-connected" };
  try {
    const auth = parseGa4Credentials(decrypt(ga4.credentials_encrypted));
    const parts = await Promise.all(
      propertyIds.map((id) => getEventCounts(auth, id, { startDate: from, endDate: to }, GA4_EVENTS_TIMEOUT_MS))
    );
    const merged = new Map<string, { name: string; count: number; keyEvents: number }>();
    for (const e of parts.flat()) {
      const m = merged.get(e.name);
      if (m) {
        m.count += e.count;
        m.keyEvents += e.keyEvents;
      } else merged.set(e.name, { ...e });
    }
    return { kind: "ok", events: [...merged.values()] };
  } catch (err) {
    // Property ids and API internals stay in the log: the result is shown
    // to client users too.
    console.warn(`[tracking-audit] GA4 events of ${clientId} failed`, describeError(err));
    return { kind: "failed" };
  }
}

// ---------------------------------------------------------------------------
// The run

async function audit(admin: SupabaseClient, clientId: string, shop: boolean, now: Date): Promise<AuditResult> {
  const today = formatInTimeZone(now, WARSAW_TZ, "yyyy-MM-dd");
  // 14 whole days ending the day before yesterday: GA4 finishes processing a
  // day within ~24-48 h, and late pay-later orders and Meta's attribution
  // settle by then.
  const window = { from: addDays(today, -15), to: addDays(today, -2) };

  const [clientRes, integrations] = await Promise.all([
    admin.from("clients").select("website_url").eq("id", clientId).maybeSingle(),
    readIntegrations(admin, clientId),
  ]);
  const websiteUrl = clientRes.error ? null : safeWebsiteUrl((clientRes.data as { website_url?: unknown } | null)?.website_url);
  const byProvider = new Map((integrations ?? []).map((r) => [r.provider, r]));
  const ga4Row = byProvider.get("ga4");
  const ga4Connected = !!ga4Row && selectedGa4Properties(ga4Row.account_ids).length > 0;

  const [site, ga4, ads, shopOrders, keyEvents] = await Promise.all([
    readSite(websiteUrl),
    readGa4(admin, clientId, ga4Connected, window.from, today, shop),
    readAds(admin, clientId, window.from, window.to, shop, {
      meta: byProvider.has("meta_ads"),
      google: byProvider.has("google_ads"),
    }),
    shop ? readShop(admin, clientId, window.from, window.to) : Promise.resolve(null),
    readKeyEvents(ga4Row, window.from, window.to, clientId),
  ]);

  return assessTracking({
    now: now.toISOString(),
    today,
    shop,
    window,
    site,
    ga4,
    keyEvents,
    meta: ads.meta,
    google: ads.google,
    shopOrders,
  });
}

const FAILED = "Sprawdzanie się nie powiodło - spróbuj ponownie za chwilę.";

async function join(job: Promise<AuditResult>): Promise<TrackingAuditResponse> {
  try {
    return { ok: true, result: await job, throttledMin: null, saved: true };
  } catch {
    return { ok: false, error: FAILED };
  }
}

/**
 * "Sprawdź": the stored result while the viewer's cooldown runs, otherwise
 * a fresh audit (stored for next time). Never throws.
 */
export async function runTrackingAuditFor(
  admin: SupabaseClient,
  opts: { clientId: string; shop: boolean; agency: boolean; now?: Date }
): Promise<TrackingAuditResponse> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const cooldown = opts.agency ? AUDIT_COOLDOWN_MIN.agency : AUDIT_COOLDOWN_MIN.client;

  // A double click (or a second tab) joins the check already running.
  const running = inFlight.get(opts.clientId);
  if (running) return join(running);
  const stored = await readLastAudit(admin, opts.clientId);
  const startedMeanwhile = inFlight.get(opts.clientId);
  if (startedMeanwhile) return join(startedMeanwhile);

  // A client-type change (engagement <-> shop) makes the old result the
  // wrong kind of audit: it neither answers nor holds the limit.
  const last = stored && stored.shop === opts.shop ? stored : null;
  const memoryAt = lastStart.get(opts.clientId);
  const left = Math.max(
    last ? cooldownLeftMin(last.checkedAt, nowIso, cooldown) : 0,
    memoryAt ? cooldownLeftMin(new Date(memoryAt).toISOString(), nowIso, cooldown) : 0
  );
  if (left > 0) {
    if (last) return { ok: true, result: last, throttledMin: left, saved: true };
    // The last result never reached the store: still hold to the limit.
    return { ok: false, error: `Sprawdzenie było przed chwilą - kolejne możliwe za ${left} min.` };
  }

  lastStart.set(opts.clientId, now.getTime());
  const job = audit(admin, opts.clientId, opts.shop, now);
  inFlight.set(opts.clientId, job);
  try {
    const result = await job;
    const saved = await writeSyncState(admin, opts.clientId, TRACKING_AUDIT_KEY, result);
    return { ok: true, result, throttledMin: null, saved };
  } catch (err) {
    // Nothing to show for it, so it doesn't count against the limit.
    lastStart.delete(opts.clientId);
    console.error(`[tracking-audit] audit of ${opts.clientId} failed`, describeError(err));
    return { ok: false, error: FAILED };
  } finally {
    inFlight.delete(opts.clientId);
  }
}
