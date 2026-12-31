"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireClientEditor } from "@/lib/integrations/guard";
import { checkSettings, type SettingKey } from "@/lib/net-profit/calc";
import { type MarginRule, MAX_RULES, validateRules } from "@/lib/net-profit/margins";
import { writeDefaultMargin, writeMargins, writeRates } from "@/lib/net-profit/store";
import { createAdminClient } from "@/lib/supabase/admin";

// "Zysk netto" settings on Wynik dzień po dniu. Agency users and the shop's
// own users may write (the same people who keep the hand-entered costs);
// requireClientEditor checks that, then the writes go through the service
// role pinned to the guarded client id. Shops only - an engagement client
// never gets net profit, whatever is posted. Callable as raw POSTs, so every
// payload is validated here again, whatever the browser checked.

export type NetProfitActionResult =
  | { ok: true; message: string }
  | { ok: false; error: string; fields?: Partial<Record<SettingKey, string>> };

const Pct = z.number().finite().nullable();
const SettingsPayload = z.object({
  client: z.string().min(1).max(64),
  marginPct: Pct,
  vatPct: Pct,
  feePct: Pct,
  returnPct: Pct,
});

const MarginsPayload = z.object({
  client: z.string().min(1).max(64),
  fileName: z.string().max(200).nullable(),
  rules: z.array(z.unknown()).max(MAX_RULES),
});

const BAD_PAYLOAD = "Nieprawidłowe dane - odśwież stronę i spróbuj jeszcze raz.";

async function guard(client: string) {
  const access = await requireClientEditor(client);
  if (!access.ok) return { ok: false as const, error: "Brak uprawnień do zmiany ustawień tego klienta." };
  if (access.clientType !== "ecommerce") return { ok: false as const, error: "Zysk netto liczymy tylko dla sklepów." };
  return access;
}

/** The default margin (ecom_settings - also Przegląd's) and VAT, fee and return rate (report_cache). */
export async function saveNetProfitSettings(raw: unknown): Promise<NetProfitActionResult> {
  const parsed = SettingsPayload.safeParse(raw);
  if (!parsed.success) return { ok: false, error: BAD_PAYLOAD };
  const { client, ...input } = parsed.data;
  const checked = checkSettings(input);
  if (!checked.ok) return { ok: false, error: "Popraw zaznaczone pola.", fields: checked.errors };

  const access = await guard(client);
  if (!access.ok) return access;

  const admin = createAdminClient();
  const { marginPct, vatPct, feePct, returnPct } = checked.settings;
  const [margin, rates] = await Promise.all([
    writeDefaultMargin(admin, access.clientId, marginPct),
    writeRates(admin, access.clientId, { vatPct, feePct, returnPct }, access.user.id),
  ]);
  if (!margin.ok) {
    return {
      ok: false,
      error: margin.missingMigration
        ? `Marży nie da się zapisać - najpierw uruchom migrację ${margin.missingMigration} w Supabase.`
        : "Nie udało się zapisać marży - spróbuj jeszcze raz.",
    };
  }
  if (!rates) return { ok: false, error: "Marża zapisana, ale VAT, prowizje i zwroty nie - spróbuj jeszcze raz." };

  // The margin is also Przegląd's profit maths: refresh the whole client.
  revalidatePath(`/${access.clientSlug}`, "layout");
  return { ok: true, message: marginPct === null ? "Zapisano. Bez marży domyślnej zysk netto jest wyłączony." : "Zapisano - zysk netto przeliczony." };
}

/** The margins file in force: the rules the browser parsed, checked again. An empty list removes it. */
export async function saveMarginRules(raw: unknown): Promise<NetProfitActionResult> {
  const parsed = MarginsPayload.safeParse(raw);
  if (!parsed.success) return { ok: false, error: BAD_PAYLOAD };
  const { client, fileName, rules } = parsed.data;

  // An empty list removes the file; anything else is checked row by row again.
  const checked = rules.length ? validateRules(rules) : { ok: true as const, rules: [] as MarginRule[] };
  if (!checked.ok) return { ok: false, error: checked.error };

  const access = await guard(client);
  if (!access.ok) return access;

  const saved = await writeMargins(
    createAdminClient(),
    access.clientId,
    checked.rules,
    checked.rules.length ? fileName?.trim().slice(0, 200) || null : null,
    access.user.id
  );
  if (!saved) return { ok: false, error: "Nie udało się zapisać marż - spróbuj jeszcze raz." };

  revalidatePath(`/${access.clientSlug}/wynik`);
  const n = checked.rules.length;
  return { ok: true, message: n ? `Zapisano marże z pliku (${n}).` : "Usunięto marże z pliku - wszędzie liczymy marżę domyślną." };
}
