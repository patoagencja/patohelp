import { NextResponse } from "next/server";

import { selectedAdAccounts } from "@/lib/connections/attach";
import {
  loadIntegration,
  type GoogleAdsCredentials,
} from "@/lib/integrations/credentials";
import { connectionTestError, describeError } from "@/lib/integrations/errors";
import {
  listAccessibleCustomers,
  probeCustomerViaServiceAccount,
} from "@/lib/integrations/google-ads";
import { isAdsServiceAccount } from "@/lib/integrations/google-ads-auth";
import { requireAgencyClientAccess } from "@/lib/integrations/guard";
import { createAdminClient } from "@/lib/supabase/admin";

/** Service-account test: probes the client's selected accounts, not the whole MCC. */
const MAX_PROBES = 10;

// Test the stored Google Ads connection: a refresh token lists the customers
// it reaches; the service account (which sees every client under the MCC)
// is asked about this client's selected accounts only.
export async function POST(request: Request) {
  const { searchParams } = new URL(request.url);
  const clientSlug = searchParams.get("client");
  if (!clientSlug) {
    return NextResponse.json({ ok: false, error: "Missing client" }, { status: 400 });
  }

  const access = await requireAgencyClientAccess(clientSlug);
  if (!access.ok) {
    return NextResponse.json({ ok: false, error: "Brak dostępu" }, { status: access.status });
  }

  const admin = createAdminClient();
  let integration;
  try {
    integration = await loadIntegration<GoogleAdsCredentials>(
      admin,
      access.clientId,
      "google_ads"
    );
  } catch (err) {
    // Decrypt failures (ENCRYPTION_KEY mismatch) used to escape as a bare
    // 500, which the button showed as a network error.
    return NextResponse.json({ ok: false, error: connectionTestError(err) });
  }
  if (!integration) {
    return NextResponse.json({ ok: false, error: "Brak integracji Google Ads" });
  }

  try {
    if (isAdsServiceAccount(integration.credentials)) {
      const selected = selectedAdAccounts(integration.accountIds).slice(0, MAX_PROBES);
      if (!selected.length) {
        return NextResponse.json({ ok: false, error: "Brak wybranych kont Google Ads." });
      }
      const readable: string[] = [];
      const denied: string[] = [];
      for (const a of selected) {
        const probe = await probeCustomerViaServiceAccount(a.id);
        if (probe.readable) readable.push(probe.account.name);
        else denied.push(probe.error?.message ?? `${a.id}: brak dostępu`);
      }
      if (!readable.length) {
        return NextResponse.json({ ok: false, error: `Test nie powiódł się: ${denied[0]}` });
      }
      return NextResponse.json({
        ok: true,
        accounts_count: readable.length,
        sample: readable.slice(0, 5),
        ...(denied.length ? { warning: denied.join(" | ") } : {}),
      });
    }

    const accounts = await listAccessibleCustomers(integration.credentials);
    return NextResponse.json({
      ok: true,
      accounts_count: accounts.length,
      sample: accounts.slice(0, 5).map((a) => a.name),
    });
  } catch (err) {
    // Only a dead token is "token wygasł"; anything else (rate limit,
    // missing env, network, a service-account setup step) shows its real
    // message.
    console.error("[google-ads/test] failed", describeError(err));
    return NextResponse.json({ ok: false, error: connectionTestError(err) });
  }
}
