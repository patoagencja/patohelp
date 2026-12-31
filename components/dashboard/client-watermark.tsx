import { AgencyWatermark } from "@/components/ui/agency-mark";
import { BrandWatermark } from "@/components/ui/brand-watermark";
import { getBrandMark } from "@/lib/branding/brand-mark-fetch";

/**
 * A branded panel's watermark: the client's own mark (app icon, else logo),
 * or Kaleido's when neither gives a usable shape. Render it in a
 * <Suspense fallback={null}>: an uncached mark is fetched on the first view
 * and the page should not wait for a decoration.
 */
export async function ClientWatermark({ iconUrl, logoUrl }: { iconUrl: string | null; logoUrl: string | null }) {
  const mark = await getBrandMark(iconUrl, logoUrl);
  return mark ? <BrandWatermark mark={mark} /> : <AgencyWatermark />;
}
