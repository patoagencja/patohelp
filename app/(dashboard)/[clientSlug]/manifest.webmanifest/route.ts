import { NextResponse } from "next/server";

import { parseAppIcon } from "@/lib/branding/app-icon";
import { clientManifest } from "@/lib/branding/manifest";
import { safeBrandColor } from "@/lib/dashboard/branding";
import { createAdminClient } from "@/lib/supabase/admin";

// The web app manifest of one client's panel: "Zainstaluj aplikację" on
// /sunew installs "Sunew" with Sunew's icon and colour. Phones fetch
// manifests WITHOUT cookies, so middleware.ts lets exactly this path through
// without a session - which is why the response holds brand facts only
// (name, icon URLs, colours, start page) and never a number from the panel.
export const dynamic = "force-dynamic";
// force-dynamic alone does not stop Next 14 from keeping a GET route's
// fetches (the Supabase read below) in its data cache for good - a changed
// logo or colour would never reach the manifest. The response's own
// Cache-Control (below) is the only caching wanted.
export const fetchCache = "force-no-store";

// lib/clients/slug.ts shape; anything else is not a client.
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

export async function GET(_request: Request, { params }: { params: { clientSlug: string } }) {
  if (!SLUG_RE.test(params.clientSlug)) return new NextResponse(null, { status: 404 });

  // No session here: the service role reads the one row, and only the brand
  // fields below ever leave this function. select("*") so a database
  // without migration 0048 still answers (Kaleido's icons then).
  const { data, error } = await createAdminClient()
    .from("clients")
    .select("*")
    .eq("slug", params.clientSlug)
    .maybeSingle();
  if (error || !data) return new NextResponse(null, { status: 404 });
  const row = data as Record<string, unknown>;

  const manifest = clientManifest({
    name: typeof row.name === "string" ? row.name : "",
    base: `/${params.clientSlug}`,
    shop: row.client_type === "ecommerce",
    icon: parseAppIcon(row.app_icon),
    brandColor: safeBrandColor(row.brand_color),
  });
  return NextResponse.json(manifest, {
    headers: {
      "Content-Type": "application/manifest+json; charset=utf-8",
      // A changed logo reaches phones within minutes; repeat fetches (every
      // page view checks installability) don't each hit the database.
      "Cache-Control": "public, max-age=300, s-maxage=600",
    },
  });
}
