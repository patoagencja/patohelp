import { Button } from "@/components/ui/button";

import { DEMO_TOUR_HREF } from "./demo-links";
import { KaleidoLogo } from "./logo";
import { MobileMenu, type NavLink } from "./mobile-menu";

export const NAV_LINKS: readonly NavLink[] = [
  { href: "#funkcje", label: "Funkcje" },
  { href: "#jak-to-dziala", label: "Jak to działa" },
  { href: "#dla-kogo", label: "Dla kogo" },
  { href: "#cennik", label: "Cennik" },
  { href: "#faq", label: "FAQ" },
];

/**
 * The floating glass bar of the app shell (sticky, see-through at the very
 * top, frosted once the page scrolls - globals.css [data-chrome-header]).
 * lg+: the section links inline; below that they move into MobileMenu.
 */
export function LandingHeader({ loginHref }: { loginHref: string }) {
  return (
    <div className="pointer-events-none sticky top-0 z-40 mx-auto w-full max-w-6xl px-3 pt-2.5 sm:px-6 md:pt-3.5">
      <header
        data-chrome-header
        className="glass glass-blur pointer-events-auto flex min-h-[60px] items-center gap-1.5 rounded-full py-2 pl-3.5 pr-2 sm:gap-2 md:min-h-16 md:pl-5"
      >
        <a href="#top" aria-label="Kaleido - na początek strony" className="shrink-0 rounded-2xl">
          <KaleidoLogo />
        </a>
        <nav aria-label="Sekcje strony" className="ml-5 hidden lg:block">
          <ul className="flex items-center gap-0.5">
            {NAV_LINKS.map((link) => (
              <li key={link.href}>
                <a
                  href={link.href}
                  className="rounded-full px-3.5 py-2 text-[14.5px] text-ink-2 transition-colors hover:bg-chip hover:text-foreground"
                >
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <span className="flex-1" />
        <a
          href={loginHref}
          className="hidden rounded-full px-4 py-2.5 text-[14.5px] font-medium text-foreground transition-colors hover:bg-chip sm:inline-flex"
        >
          Zaloguj
        </a>
        <Button asChild size="pill" className="px-4 sm:px-[18px]">
          <a href={DEMO_TOUR_HREF}>Zobacz demo</a>
        </Button>
        <MobileMenu links={NAV_LINKS} loginHref={loginHref} />
      </header>
    </div>
  );
}
