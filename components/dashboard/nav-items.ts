import {
  BellRing,
  BookOpen,
  CalendarDays,
  CalendarRange,
  ClipboardCheck,
  FileText,
  FlaskConical,
  Globe,
  Image as ImageIcon,
  LayoutDashboard,
  LayoutGrid,
  Megaphone,
  Newspaper,
  Plug,
  Settings,
  ShoppingBag,
  Sunrise,
  TableProperties,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  /** Shorter label for the phone tab bar. */
  short?: string;
  icon: LucideIcon;
  /**
   * Phone-first place: it leads the phone tab bar but stays out of the
   * desktop bar (there it is in the "…" menu and ⌘K).
   */
  phoneFirst?: boolean;
  /**
   * Sub-pages that belong to this place (Kreacje inside Reklamy). The
   * sidebar reveals them only while you are in that place, so the resting
   * menu stays at four items.
   */
  children?: NavItem[];
  /** A count next to the label (designs waiting in "Do akceptacji"). */
  badge?: number;
  /**
   * The count is information, not a call to act (the agency waiting on the
   * client): shown in the menus, never bubbled up to the "…" / Więcej
   * buttons.
   */
  quietBadge?: boolean;
};

/**
 * "Do akceptacji" in the nav (lib/approvals): `pending` designs wait for the
 * client's decision. Absent = no tab (a client nobody sent designs to, or
 * the migration hasn't run).
 */
export interface ApprovalsNavState {
  pending: number;
}

export type NavGroup = {
  id: "main" | "more" | "agency";
  /** Visible group heading; the main group has none. */
  label?: string;
  items: NavItem[];
};

/** Fired by "Jak czytać panel" in the menus; HeaderMenu starts the tour. */
export const HELP_EVENT = "pato:help";

/**
 * Single source of truth for the dashboard navigation (2026: the top bar's
 * section pill via topNavItems(), the "…" menu, the phone tab bar + its
 * "Więcej" sheet, the phone header's page name, the command palette).
 *
 *   engagement client: Przegląd · Reklamy · Strona www · Raporty · Więcej on
 *                      the phone (Kalendarz leads the Więcej sheet); the
 *                      desktop bar: Przegląd · Reklamy · Strona · Kalendarz ·
 *                      Alerty
 *   e-commerce client: Dziś · Przegląd · Sprzedaż · Reklamy · Więcej on the
 *                      phone (Strona www and Kalendarz lead the Więcej
 *                      sheet, Raporty in it); the desktop bar: Przegląd ·
 *                      Sprzedaż · Reklamy · Strona · Kalendarz, with Dziś
 *                      and Alerty in its "…" menu (Alerty also on the bell)
 *   seasonal client:   Sezon right after Przegląd; the phone tab bar keeps
 *                      its first four, so the last main places drop into
 *                      the "Więcej" sheet (mobile-nav.tsx)
 *
 * Kreacje lives inside Reklamy, "Wynik dzień po dniu" inside Sprzedaż;
 * Kalendarz is the last main place (a planning tool clients kept missing
 * under "…"); Alerty, Newsy, Słowniczek and Połączenia are under
 * "Więcej" (alerts are also one tap away via the header bell); agency tools
 * are a separate group at the bottom. Routes are unchanged.
 *
 * "Do akceptacji" (lib/approvals) leads "Więcej" when shown: always for
 * the agency, for a client once designs were sent. Its pending count rides
 * on the "…" / Więcej buttons for the client (attentionCount); for the
 * agency it is a quiet count in the menu only.
 */
export function buildNav({
  base,
  isEcommerce,
  isSeasonal = false,
  isAgency,
  omit = [],
  approvals,
}: {
  base: string;
  isEcommerce: boolean;
  /** clients.season is set (lib/season): adds the Sezon view. */
  isSeasonal?: boolean;
  isAgency: boolean;
  omit?: string[];
  /** Set when the "Do akceptacji" tab is shown (see ApprovalsNavState). */
  approvals?: ApprovalsNavState | null;
}): NavGroup[] {
  const keep = (i: NavItem) => !omit.includes(i.href);

  const reports: NavItem = { href: `${base}/raport`, label: "Raporty", icon: FileText };
  // What is coming and when to start preparing: holidays and shopping
  // occasions with lead-time phases (lib/calendar). A main place, so it has
  // a pill in the desktop bar; on the phone it is past the four tabs and
  // leads the "Więcej" sheet.
  const calendar: NavItem = { href: `${base}/kalendarz`, label: "Kalendarz", icon: CalendarDays };

  const main: NavItem[] = [
    // Shops: the first phone tab, the one under the thumb - "how did we sell
    // yesterday, what do we do today" is a shop owner's first question of
    // the day. Engagement clients keep Przegląd first: their day isn't
    // counted in sales (the page still works for them on a direct link, in
    // clicks and visits).
    ...(isEcommerce ? [{ href: `${base}/dzis`, label: "Dziś", icon: Sunrise, phoneFirst: true }] : []),
    { href: base, label: "Przegląd", icon: LayoutDashboard },
    // Right after Przegląd on purpose: in season it is the page a seasonal
    // client opens first, so it must keep a phone tab slot over the pages
    // after it (a seasonal shop: Dziś · Przegląd · Sezon · Sprzedaż).
    ...(isSeasonal ? [{ href: `${base}/sezon`, label: "Sezon", icon: CalendarRange }] : []),
    ...(isEcommerce
      ? [
          {
            href: `${base}/sprzedaz`,
            label: "Sprzedaż",
            icon: ShoppingBag,
            // Revenue minus every ad channel per day: the sheet shops kept by hand.
            children: [{ href: `${base}/wynik`, label: "Wynik dzień po dniu", short: "Wynik", icon: TableProperties }],
          },
        ]
      : []),
    {
      href: `${base}/reklamy`,
      label: "Reklamy",
      icon: Megaphone,
      children: [
        { href: `${base}/kreacje`, label: "Kreacje", icon: ImageIcon },
        // Judged on purchases and sales value: shops only (engagement
        // clients never see ROAS).
        ...(isEcommerce ? [{ href: `${base}/kreacje/testy`, label: "Testy kreacji", icon: FlaskConical }] : []),
      ],
    },
    { href: `${base}/witryna`, label: "Strona www", short: "Strona", icon: Globe },
    // Engagement clients keep Raporty in the fourth phone tab; Kalendarz
    // comes after it (the desktop bar leaves Raporty out).
    ...(isEcommerce ? [] : [reports]),
    calendar,
  ];

  const more: NavItem[] = [
    // First under "Więcej": when designs wait, it is the one thing there
    // the client has to act on (its count also lights up "…" / Więcej).
    ...(approvals
      ? [
          {
            href: `${base}/akceptacja`,
            label: "Do akceptacji",
            short: "Akceptacja",
            icon: ClipboardCheck,
            badge: approvals.pending,
            quietBadge: isAgency,
          },
        ]
      : []),
    ...(isEcommerce ? [reports] : []),
    { href: `${base}/alerty`, label: "Alerty", icon: BellRing },
    // Industry news is written for marketers ("niższe CPM", "szybsze testy
    // A/B") - agency only until it says what it means for the client.
    ...(isAgency ? [{ href: `${base}/newsy`, label: "Newsy", icon: Newspaper }] : []),
    { href: `${base}/slowniczek`, label: "Słowniczek pojęć", short: "Słowniczek", icon: BookOpen },
    // Where the data comes from: what the client grants our agency identity
    // and whether it still works - theirs to fix without asking us.
    { href: `${base}/polaczenia`, label: "Połączenia", icon: Plug },
  ];

  const agency: NavItem[] = isAgency
    ? [
        { href: `${base}/settings`, label: "Ustawienia", icon: Settings },
        { href: `/clients`, label: "Wszyscy klienci", icon: LayoutGrid },
      ]
    : [];

  const groups: NavGroup[] = [
    {
      id: "main",
      items: main
        .filter(keep)
        .map((i) => (i.children ? { ...i, children: i.children.filter(keep) } : i)),
    },
    { id: "more", label: "Więcej", items: more.filter(keep) },
    { id: "agency", label: "Agencja", items: agency.filter(keep) },
  ];
  return groups.filter((g) => g.items.length > 0);
}

/**
 * What the "…" menu / phone "Więcej" button should flag: the counts that ask
 * the viewer to act, among the given items (quiet ones left out).
 */
export function attentionCount(items: NavItem[]): number {
  return items.reduce((sum, i) => sum + (!i.quietBadge && i.badge && i.badge > 0 ? i.badge : 0), 0);
}

/** Every item, children flattened after their parent. */
export function flattenNav(groups: NavGroup[]): NavItem[] {
  return groups.flatMap((g) => g.items.flatMap((i) => [i, ...(i.children ?? [])]));
}

/**
 * The item the current path belongs to. Exact match first, then the deepest
 * prefix (settings/digest-preview -> Ustawienia). The overview only matches
 * exactly, otherwise it would claim every page.
 */
export function findActive(groups: NavGroup[], pathname: string, base: string): NavItem | undefined {
  const all = flattenNav(groups);
  const exact = all.find((i) => i.href === pathname);
  if (exact) return exact;
  return all
    .filter((i) => i.href !== base && pathname.startsWith(`${i.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0];
}

/** The top-level place an item belongs to (Kreacje -> Reklamy). */
export function findSection(groups: NavGroup[], item: NavItem | undefined): NavItem | undefined {
  if (!item) return undefined;
  for (const g of groups) {
    for (const i of g.items) {
      if (i.href === item.href || i.children?.some((c) => c.href === item.href)) return i;
    }
  }
  return undefined;
}

/**
 * The 2026 top bar's sections (Przeglad-pastel): Przegląd · [Sezon] ·
 * [Sprzedaż] · Reklamy · Strona · Kalendarz · [Alerty]. Raporty, Newsy and
 * Słowniczek move into the "…" menu; Kreacje stays a child of Reklamy (its
 * tabs + active state).
 */
export function topNavItems(groups: NavGroup[]): NavItem[] {
  const main = groups.find((g) => g.id === "main")?.items ?? [];
  const more = groups.find((g) => g.id === "more")?.items ?? [];
  const alerts = more.find((i) => i.href.endsWith("/alerty"));
  // Dziś is phone-first: on a desktop Przegląd shows the whole day at once,
  // and a seasonal shop's bar has no room for a sixth tab.
  const tabs = main.filter((i) => !i.href.endsWith("/raport") && !i.phoneFirst);
  // Alerty only while the bar has room: a shop's five main tabs (with
  // Kalendarz) leave none - a sixth was cut to "Al…" next to the header
  // controls. The bell right beside it opens the same page, and Alerty
  // stays in the "…" menu.
  return [...tabs, ...(alerts && tabs.length < 5 ? [alerts] : [])];
}
