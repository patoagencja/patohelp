import type { CampaignProfitResult, ProductProfitTable } from "./breakdown";
import type { NetProfitSettings, NetProfitView, NetProfitYearAgo } from "./calc";
import type { MatchSummary } from "./margins";

/** The margins file in force, as the page shows it (its rows stay on the server). */
export interface MarginsFileInfo {
  fileName: string | null;
  /** ISO time of the upload ("" when unknown). */
  uploadedAt: string;
  rules: number;
  /** Rows giving a product (or SKU) its own margin. */
  products: number;
  /** Rows giving a category its margin. */
  categories: number;
}

/** "Zysk netto" on Wynik: the numbers, where the margins came from, what the settings panel shows. */
export interface NetProfitData {
  /** null until the default margin is set (or when the settings couldn't be read). */
  view: NetProfitView | null;
  /** How the file's margins meet the range's products; null when the shop sends no product split. */
  products: MatchSummary | null;
  /** "Zysk na produktach" over the finished days; null without a split or without a product the file prices. */
  productTable?: ProductProfitTable | null;
  /** Against the matched days a year back; null until the default margin is set. */
  yearAgo?: NetProfitYearAgo | null;
  /**
   * "Zysk netto na kampaniach": a promise on the live page (it streams in
   * under the card), the value itself in the demo; null when not shown.
   */
  campaigns?: CampaignProfitResult | Promise<CampaignProfitResult | null> | null;
  config: {
    settings: NetProfitSettings;
    /** False when ecom_settings (migration 0021) isn't there: the default margin can't be kept. */
    marginAvailable: boolean;
    /** False when report_cache couldn't be read. */
    storeOk: boolean;
    file: MarginsFileInfo | null;
  };
  /** The settings read failed: the section says so and shows no numbers. */
  failed?: boolean;
}
