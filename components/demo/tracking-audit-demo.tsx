"use client";

import { useEffect, useRef, useState } from "react";

import { TrackingAuditView } from "@/components/dashboard/website/tracking-audit-view";
import type { AuditResult } from "@/lib/tracking-audit/assess";

/**
 * "Audyt mierzenia" on the public demo: the precomputed result of the demo
 * shop (lib/demo/story.ts). "Sprawdź ponownie" plays the short wait and
 * shows the same sample result - the demo never fetches a site.
 */
export function TrackingAuditDemo({ result, lang = "pl" }: { result: AuditResult; lang?: "pl" | "en" }) {
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  function check() {
    setNotice(null);
    setPending(true);
    timer.current = window.setTimeout(() => {
      setPending(false);
      setNotice(
        lang === "en"
          ? "A sample result - the demo doesn't check a real website."
          : "To przykładowy wynik - w demo nie sprawdzamy prawdziwej strony."
      );
    }, 1400);
  }

  return (
    <TrackingAuditView
      result={result}
      shop
      websiteUrl={result.website.url}
      agency={false}
      clientSlug="demo-full"
      pending={pending}
      onCheck={check}
      notice={notice}
      lang={lang}
    />
  );
}
