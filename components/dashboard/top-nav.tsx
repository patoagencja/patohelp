"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

import {
  buildNav,
  findActive,
  findSection,
  topNavItems,
  type ApprovalsNavState,
} from "@/components/dashboard/nav-items";
import { SegmentedTrack, segmentedItem } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";

/**
 * The floating bar's section switcher: a sliding segmented pill of links
 * (Przegląd · [Sezon] · [Sprzedaż] · Reklamy · Strona · Alerty). Kreacje
 * lights up Reklamy. aria-current carries the selection for assistive tech;
 * the pill fill + contrast carry it visually. The guided tour points at this
 * nav (aria-label "Sekcje").
 */
export function TopNav({
  base,
  isEcommerce,
  isSeasonal = false,
  isAgency,
  omit = [],
  approvals,
  className,
}: {
  base: string;
  isEcommerce: boolean;
  isSeasonal?: boolean;
  isAgency: boolean;
  omit?: string[];
  approvals?: ApprovalsNavState | null;
  className?: string;
}) {
  const pathname = usePathname();
  const sp = useSearchParams();
  // The public demo keeps its language switch across tabs.
  const suffix = sp.get("lang") === "en" ? "?lang=en" : "";
  const groups = buildNav({ base, isEcommerce, isSeasonal, isAgency, omit, approvals });
  const items = topNavItems(groups);
  const section = findSection(groups, findActive(groups, pathname, base));

  return (
    <SegmentedTrack as="nav" aria-label="Sekcje" className={cn("flex rounded-full bg-chip p-1", className)}>
      {items.map((item) => {
        const on = section?.href === item.href;
        return (
          <Link
            key={item.href}
            href={`${item.href}${suffix}`}
            aria-current={on ? "page" : undefined}
            className={segmentedItem(
              on,
              "min-h-11 justify-center px-3.5 text-sm xl:px-4"
            )}
          >
            {item.short ?? item.label}
          </Link>
        );
      })}
    </SegmentedTrack>
  );
}

/** A page reachable by link but kept out of the nav (the demo's Sezon). */
export type UnlistedPage = { href: string; label: string };

/** Phone header: the current page's short name ("Przegląd"). */
export function PageName({
  base,
  isEcommerce,
  isSeasonal = false,
  isAgency,
  approvals,
  unlisted = [],
  className,
}: {
  base: string;
  isEcommerce: boolean;
  isSeasonal?: boolean;
  isAgency: boolean;
  approvals?: ApprovalsNavState | null;
  /** Named here though not in the nav, so their header isn't left blank. */
  unlisted?: UnlistedPage[];
  className?: string;
}) {
  const pathname = usePathname();
  const item = findActive(buildNav({ base, isEcommerce, isSeasonal, isAgency, approvals }), pathname, base);
  const name =
    (item ? item.short ?? item.label : null) ??
    unlisted.find((p) => pathname === p.href || pathname.startsWith(`${p.href}/`))?.label;
  if (!name) return null;
  return <span className={className}>{name}</span>;
}
