import type { Anomaly } from "@/lib/alerts/anomalies";
import { attentionAlerts } from "@/lib/alerts/overview-story";
import { analyzeBudgetWaste, campaignUnits, type WasteResult } from "@/lib/budget-waste/analyze";
import type { CampaignRow } from "@/lib/dashboard/metrics";
import { diagnoseDrop, type DropDiagnosis } from "@/lib/diagnose/drop";
import type { DemoLang } from "@/lib/demo/dashboard";
import { auditEn, dropEn, recapEn, wasteEn } from "@/lib/demo/english";
import { getDemoRecords } from "@/lib/demo/records";
import type { DemoSource } from "@/lib/demo/source";
import { alertsAtVisit, storyAuditInput, storyDiagnoseInput, storyRecapInput } from "@/lib/demo/story";
import { assessTracking, type AuditResult } from "@/lib/tracking-audit/assess";
import { alertSnapshot, buildRecap, type Recap } from "@/lib/visits/recap";

// The assistant cards of the public demo, each by the very function a live
// client's page calls, fed the demo's own days (lib/demo/story.ts lays the
// week's events over them). No database, no external site, no AI: the same
// source and date give the same cards.

/** "Dlaczego spadło?" for the demo shop, or null when nothing dropped. */
export function getDemoDropDiagnosis(src: DemoSource, lang: DemoLang = "pl"): DropDiagnosis | null {
  // The campaign names the card may quote come in the page's language.
  const d = diagnoseDrop(storyDiagnoseInput(src, lang));
  return d && lang === "en" ? dropEn(d) : d;
}

/**
 * "Gdzie przepalamy budżet" on the demo's campaign rows (the Reklamy table's
 * own numbers). Campaign level only: the demo's ad sets belong to the
 * burned-out creative, not to a whole period.
 */
export function getDemoBudgetWaste(campaigns: CampaignRow[], lang: DemoLang = "pl"): WasteResult {
  const totalSpend = campaigns.reduce((s, c) => s + c.spendMinorUnits, 0);
  const result = analyzeBudgetWaste({
    kind: "ecommerce",
    totalSpend,
    // The demo's one window always ends today.
    campaigns: campaignUnits(campaigns, { endIsToday: true }),
    adsets: [],
    current: true,
  });
  return lang === "en" ? wasteEn(result) : result;
}

/** What the bell counts (Pilne + Ważne), as the live recap does. */
const needingLook = (list: Anomaly[]) => attentionAlerts(list);

/**
 * "Co nowego od Twojej ostatniej wizyty": always shown in the demo, from a
 * fictional visit three days ago (lib/demo/story.ts). Nothing is stored.
 */
export function getDemoRecap(src: DemoSource, alerts: Anomaly[], lang: DemoLang = "pl", now = new Date()): Recap | null {
  const current = needingLook(alerts);
  const recap = buildRecap(
    storyRecapInput(src, {
      nowMs: now.getTime(),
      records: getDemoRecords(src),
      snapshot: alertSnapshot(alertsAtVisit(src, current)),
      alerts: current.map((a) => ({ id: a.id, title: a.title })),
    })
  );
  return recap && lang === "en" ? recapEn(recap) : recap;
}

/** "Audyt mierzenia": the precomputed result of a check run yesterday morning. */
export function getDemoTrackingAudit(src: DemoSource, lang: DemoLang = "pl"): AuditResult {
  const result = assessTracking(storyAuditInput(src));
  return lang === "en" ? auditEn(result) : result;
}
