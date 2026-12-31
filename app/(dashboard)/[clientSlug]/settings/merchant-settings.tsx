import { CheckCircle2, Clock, TriangleAlert } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { agoText } from "@/lib/alerts/site-guard";
import { merchantServiceAccountSetup, type MerchantServiceAccountSetup } from "@/lib/integrations/merchant-center";
import {
  MERCHANT_CONFIG_KEY,
  MERCHANT_STATUS_KEY,
  merchantAccessMessage,
  readMerchantConfig,
  readMerchantSnapshot,
  type MerchantConfig,
  type MerchantSnapshot,
} from "@/lib/integrations/merchant-status";
import { readClientSyncStates } from "@/lib/integrations/sync-state";
import { createAdminClient } from "@/lib/supabase/admin";

import { CopyTextButton } from "./copy-text-button";
import { MerchantForm } from "./merchant-form";

const groupThousands = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");

function produkty(n: number): string {
  if (n === 1) return "produkt";
  const d = n % 10;
  const t = n % 100;
  return d >= 2 && d <= 4 && (t < 12 || t > 14) ? "produkty" : "produktów";
}

type Tone = "ok" | "warn" | "wait" | "muted";

/** The one status line under the title: what the last attempt or scan says. */
function statusOf(
  config: MerchantConfig | null,
  snap: MerchantSnapshot | null,
  nowMs: number,
  ctx: { projectId: string | null; envVar: string | null }
): { tone: Tone; text: string } {
  if (!config) return { tone: "muted", text: "Nie ustawiono - wpisz ID, a sprawdzimy, czy reklamy nie prowadzą do produktów bez stanu." };
  const current = snap && snap.merchantId === config.merchantId ? snap : null;
  if (!current || !current.triedAt) return { tone: "wait", text: "Sprawdzimy przy najbliższej synchronizacji Google Ads (co 30 min)." };
  if (current.access !== "ok") {
    return {
      tone: current.access === "error" ? "wait" : "warn",
      text: merchantAccessMessage(current.access, ctx),
    };
  }
  if (current.scan && current.scan.pages > 0) {
    return { tone: "wait", text: `Działa · sprawdzanie katalogu w toku (${groupThousands(current.scan.scanned)} ${produkty(current.scan.scanned)})` };
  }
  const c = current.catalog;
  const checked = Date.parse(current.checkedAt ?? "");
  if (!c || !Number.isFinite(checked)) return { tone: "ok", text: "Dostęp działa · produkty sprawdzimy przy najbliższej synchronizacji" };
  return {
    tone: "ok",
    text: `Działa · sprawdzono ${agoText(nowMs - checked)} · ${groupThousands(c.products)} ${produkty(c.products)}, ${groupThousands(c.outOfStock)} bez stanu, ${groupThousands(c.disapproved)} odrzuconych${c.partial ? " (część katalogu)" : ""}`,
  };
}

const TONE: Record<Tone, { className: string; Icon: typeof CheckCircle2 | null }> = {
  ok: { className: "text-foreground", Icon: CheckCircle2 },
  warn: { className: "text-warning", Icon: TriangleAlert },
  wait: { className: "text-muted-foreground", Icon: Clock },
  muted: { className: "text-muted-foreground", Icon: null },
};

/**
 * Ustawienia → Integracje → Google Merchant Center (shops only): the id
 * field with "Sprawdź", the status of the last attempt or scan, and the
 * steps to add the service account. Reads our own store only; Merchant
 * Center is called on the agency's click (merchant-actions.ts) and by the
 * Google Ads cron, never by this render.
 */
export async function MerchantSettingsCard({
  clientId,
  clientSlug,
  googleAdsConnected,
}: {
  clientId: string;
  clientSlug: string;
  googleAdsConnected: boolean;
}) {
  const states = await readClientSyncStates(createAdminClient(), clientId, [MERCHANT_CONFIG_KEY, MERCHANT_STATUS_KEY]);
  return (
    <MerchantSettingsView
      clientSlug={clientSlug}
      config={readMerchantConfig(states?.get(MERCHANT_CONFIG_KEY))}
      snap={readMerchantSnapshot(states?.get(MERCHANT_STATUS_KEY))}
      setup={merchantServiceAccountSetup()}
      googleAdsConnected={googleAdsConnected}
      nowMs={Date.now()}
    />
  );
}

/** The card itself, from what the loader read. */
export function MerchantSettingsView({
  clientSlug,
  config,
  snap,
  setup,
  googleAdsConnected,
  nowMs,
}: {
  clientSlug: string;
  config: MerchantConfig | null;
  snap: MerchantSnapshot | null;
  setup: MerchantServiceAccountSetup;
  googleAdsConnected: boolean;
  nowMs: number;
}) {
  const status = statusOf(config, snap, nowMs, { projectId: setup.projectId, envVar: setup.envVar });
  const { className, Icon } = TONE[status.tone];
  const current = config && snap?.merchantId === config.merchantId ? snap : null;
  const working = status.tone === "ok";
  const detail = current && current.access !== "ok" && current.access !== "no_key" ? current.accessDetail : null;

  return (
    <Card id="merchant-center" className="scroll-mt-32">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Google Merchant Center
          {working ? <CheckCircle2 className="h-4 w-4 text-positive" aria-hidden /> : null}
        </CardTitle>
        <CardDescription>Produkty bez stanu i odrzucone, na które idą reklamy Google.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="space-y-1">
          <p className={`flex items-start gap-1.5 text-sm ${className}`}>
            {Icon ? <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${status.tone === "ok" ? "text-positive" : ""}`} aria-hidden /> : null}
            <span className="min-w-0 break-words">{status.text}</span>
          </p>
          {detail ? (
            <p className="break-words pl-[22px] text-xs text-muted-foreground [overflow-wrap:anywhere]">Google: {detail}</p>
          ) : null}
          {!googleAdsConnected ? (
            <p className="text-xs text-warning">
              Klient nie ma połączonego Google Ads - produkty sprawdzamy razem z jego synchronizacją.
            </p>
          ) : null}
        </div>

        <MerchantForm clientSlug={clientSlug} savedId={config?.merchantId ?? null} />

        <details open={!working || undefined} className="group rounded-[18px] bg-chip p-3 text-xs text-muted-foreground">
          <summary className="cursor-pointer rounded-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Jak dać nam dostęp (raz, ok. 2 minuty)
          </summary>
          <div className="mt-3 space-y-3">
            {setup.email ? (
              <div className="space-y-1.5">
                <p className="kick !text-[11px]">Adres konta serwisowego</p>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="min-w-0 max-w-full break-all rounded-[10px] bg-card px-2.5 py-1.5 text-foreground dark:bg-[var(--chip-hover)]">
                    {setup.email}
                  </code>
                  <CopyTextButton text={setup.email} />
                </div>
              </div>
            ) : (
              <p className="text-warning">
                {merchantAccessMessage(setup.problem === "invalid" ? "key_invalid" : "no_key", { envVar: setup.envVar })}
              </p>
            )}
            <ol className="list-decimal space-y-1.5 pl-5 leading-relaxed">
              <li>
                Otwórz <b className="text-foreground">merchants.google.com</b> i wybierz sklep klienta. ID konta to liczba w
                prawym górnym rogu, przy nazwie sklepu - wpisz ją powyżej.
              </li>
              <li>
                Kliknij <b className="text-foreground">koło zębate</b> (Ustawienia) → <b className="text-foreground">Ludzie i dostęp</b>{" "}
                → <b className="text-foreground">Dodaj osobę</b>.
              </li>
              <li>
                Wklej adres konta serwisowego, zaznacz dostęp <b className="text-foreground">„Standardowy”</b> i kliknij{" "}
                <b className="text-foreground">Dodaj osobę</b>. Konto serwisowe nie musi niczego akceptować.
              </li>
              <li>
                Wróć tutaj i kliknij <b className="text-foreground">„Sprawdź”</b>. Jeśli pokaże, że Merchant API jest wyłączone:
                console.cloud.google.com → projekt{setup.projectId ? <> <b className="text-foreground">{setup.projectId}</b></> : null} →
                Interfejsy API i usługi → Biblioteka → „Merchant API” → Włącz.
              </li>
            </ol>
            <p>
              Sklep z kontem zaawansowanym (kilka sklepów pod jednym kontem): wpisz ID konkretnego sklepu, nie konta
              nadrzędnego. Sprawdzamy co ok. 6 godzin; klient widzi alert tylko wtedy, gdy reklamy wydawały na takie produkty
              (albo, bez danych z reklam, gdy się sprzedawały).
            </p>
          </div>
        </details>
      </CardContent>
    </Card>
  );
}
