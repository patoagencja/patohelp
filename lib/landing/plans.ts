// The landing page's pricing (app/kaleido/pricing.tsx) as data. The section
// renders whatever PLANS lists: one plan as a single card, two or three as a
// row of cards (e.g. tiers by monthly ad spend, each with its spendBand). To
// change the offer, edit or add Plan objects and point PLANS at them - the
// component needs no change. lib/landing/plans.test.ts checks the rules
// below for whatever PLANS holds.
//
// Prices are net (the page says "netto") and in grosze, like every amount
// in the app (formatPlnWhole shows them).
//
// Import-free: the unit tests run this file directly under Node's type
// stripping, which can't resolve "@/..." imports.

export interface Plan {
  /** Stable key (React key). */
  id: string;
  /** The card's title. */
  name: string;
  /** One line under the name. */
  tagline: string;
  /** Monthly fee, net, grosze. */
  monthlyMinorUnits: number;
  /** One-time setup fee ("Wdrożenie"), net, grosze; 0 = none. */
  setupMinorUnits: number;
  /**
   * The monthly ad spend this plan is for, as the card shows it ("do 50 tys.
   * zł"). null = any spend: only valid when PLANS holds a single plan.
   */
  spendBand: string | null;
  /** Minimum contract, months. */
  contractMonths: number;
  /** Paying a year up front instead of monthly, net, grosze. */
  annualPrepayMinorUnits?: number;
  /** What the plan includes, one short line each. */
  features: readonly string[];
  /** With several plans: the one the page points at (at most one). */
  featured?: boolean;
}

/** Today's single plan: one price for every customer. */
export const KALEIDO_PLAN: Plan = {
  id: "kaleido",
  name: "Kaleido",
  tagline: "Pełny panel, wszystkie funkcje.",
  monthlyMinorUnits: 500_00,
  setupMinorUnits: 3_000_00,
  spendBand: null,
  contractMonths: 12,
  annualPrepayMinorUnits: 5_000_00,
  features: [
    "Meta Ads, Google Ads, Google Analytics 4, TikTok Ads i sprzedaż sklepu w jednym panelu",
    "Dane odświeżane co godzinę",
    "Codzienne podsumowanie AI po polsku",
    "Alerty i strażnik sklepu",
    "Wynik dzień po dniu, testy kreacji, tryb prezentacji",
    "Widok „Dziś” na telefon, eksport do Excela, link z hasłem",
    "Wdrożenie: podpinamy konta i ustawiamy panel",
  ],
};

/** What the pricing section shows, in this order. */
export const PLANS: readonly Plan[] = [KALEIDO_PLAN];

/** The line under the cards for resellers. */
export const PARTNER_PRICING_NOTE = "Agencje i freelancerzy: zapytaj o cennik dla partnerów.";
