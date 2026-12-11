import type { Metadata } from "next";

import { Sky } from "@/components/ui/sky";
import { LANDING_ORIGIN } from "@/lib/landing/host";

import { Comparison } from "./comparison";
import { Faq } from "./faq";
import { LandingHeader } from "./landing-header";
import { Pricing } from "./pricing";
import { Audience, Features, FinalCta, Hero, Integrations, LandingFooter, Problem, Steps } from "./sections";

const TITLE = "Kaleido - wyniki reklam, które zrozumiesz w 30 sekund";
const DESCRIPTION =
  "Meta Ads, Google Ads, Google Analytics 4 i sprzedaż sklepu w jednym panelu, po polsku. Codzienne podsumowanie AI i alert, zanim mały problem zrobi się duży. Bez pięciu logowań i ręcznych Exceli.";

// The only indexable page: the panel's own pages say nothing about robots,
// and the share/password pages opt out themselves. Canonical and link
// previews point at the bare domain the page is built for (the /kaleido
// preview on the panel's domain is the same page).
export const metadata: Metadata = {
  metadataBase: new URL(LANDING_ORIGIN),
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/" },
  robots: { index: true, follow: true },
  openGraph: {
    type: "website",
    locale: "pl_PL",
    url: "/",
    siteName: "Kaleido",
    title: TITLE,
    description: DESCRIPTION,
    images: [
      {
        url: "/kaleido/og.jpg",
        width: 1200,
        height: 630,
        alt: "Przegląd sklepu w Kaleido: sprzedaż, wizyty i komentarz AI na jednym ekranie (dane przykładowe).",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: ["/kaleido/og.jpg"],
  },
};

// The panel follows only a saved choice (app/layout.tsx); a visitor here has
// none, so the page follows the system setting. Runs while the HTML is
// parsed, before anything below it paints.
const SYSTEM_THEME = `(function(){try{var t=localStorage.getItem('theme');if(t!=='light'&&t!=='dark'&&window.matchMedia('(prefers-color-scheme: dark)').matches){document.documentElement.classList.add('dark')}}catch(e){}})();`;

/**
 * The sales landing page: kaleidodata.com's "/" (rewritten here by
 * middleware.ts) and /kaleido on any host. Static and server-rendered; the
 * demo request form and the phone menu are the only client components.
 */
export default function KaleidoLandingPage() {
  const loginHref = `${process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "") ?? ""}/login`;
  return (
    <div id="top" className="relative isolate flex min-h-screen flex-col overflow-x-clip bg-background text-foreground">
      <script dangerouslySetInnerHTML={{ __html: SYSTEM_THEME }} />
      <a href="#main" className="skip-link">
        Przejdź do treści
      </a>
      <Sky />
      <LandingHeader loginHref={loginHref} />
      <main id="main" tabIndex={-1} className="flex-1 outline-none">
        <Hero />
        <Problem />
        <Comparison />
        <Features />
        <Integrations />
        <Steps />
        <Audience />
        <Pricing />
        <Faq />
        <FinalCta />
      </main>
      <LandingFooter loginHref={loginHref} />
    </div>
  );
}
