"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

import { AskUsSheet } from "@/components/dashboard/ask-us/ask-us-sheet";
import {
  ASK_US_EVENT,
  registerAskUsHost,
  type AskUsRequest,
  type AskUsTab,
} from "@/components/dashboard/ask-us/bridge";
import { buildContext, pageOf, rangeFromSearch, type AskContext } from "@/lib/ask-us/rules";

/**
 * The one "Zapytaj nas" sheet of the panel. Mounted by the layout only for
 * a client viewer (password-link accounts included) once migration 0052 has
 * run; while it is mounted the cards show their buttons (bridge.ts).
 *
 * Where and when are read at the moment of asking, straight from the
 * address bar: the page under the client's slug and the date range the page
 * is showing (?range= / ?from=&to=), exactly as the page itself reads them.
 */
export function AskUsHost({ clientSlug, initialCount }: { clientSlug: string; initialCount: number }) {
  const pathname = usePathname();
  const [count, setCount] = useState(initialCount);
  const [open, setOpen] = useState<{ context: AskContext; tab: AskUsTab; key: number } | null>(null);

  useEffect(() => registerAskUsHost({ clientSlug, count }), [clientSlug, count]);

  useEffect(() => {
    const onAsk = (e: Event) => {
      const detail = (e as CustomEvent<AskUsRequest>).detail;
      if (!detail?.target) return;
      const page = pageOf(window.location.pathname, clientSlug) ?? "";
      const context = buildContext(detail.target, { page, range: rangeFromSearch(window.location.search, page) });
      if (context) setOpen({ context, tab: detail.tab, key: Date.now() });
    };
    window.addEventListener(ASK_US_EVENT, onAsk);
    return () => window.removeEventListener(ASK_US_EVENT, onAsk);
  }, [clientSlug]);

  // Another page, another context: never keep a sheet about the old one.
  useEffect(() => setOpen(null), [pathname]);

  if (!open) return null;
  return (
    <AskUsSheet
      key={open.key}
      clientSlug={clientSlug}
      context={open.context}
      initialTab={open.tab}
      count={count}
      onAsked={() => setCount((c) => c + 1)}
      onClose={() => setOpen(null)}
    />
  );
}
