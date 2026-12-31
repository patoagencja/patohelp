"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { TrackingAuditView } from "@/components/dashboard/website/tracking-audit-view";
import type { AuditResult } from "@/lib/tracking-audit/assess";

import { runTrackingAudit } from "./actions";

/**
 * "Audyt mierzenia" on the Witryna page: the last stored result on load
 * (read from our own table - nothing external), a fresh check only on
 * "Sprawdź".
 */
export function TrackingAudit({
  clientSlug,
  initial,
  shop,
  websiteUrl,
  agency,
}: {
  clientSlug: string;
  initial: AuditResult | null;
  shop: boolean;
  websiteUrl: string | null;
  agency: boolean;
}) {
  const [result, setResult] = useState<AuditResult | null>(initial);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function check() {
    setNotice(null);
    startTransition(async () => {
      try {
        const res = await runTrackingAudit({ clientSlug });
        if (!res.ok) {
          toast.error(res.error);
          return;
        }
        setResult(res.result);
        if (res.throttledMin) {
          setNotice(`To wynik sprzed chwili - kolejne sprawdzenie możliwe za ${res.throttledMin} min.`);
        }
      } catch {
        toast.error("Nie udało się połączyć z serwerem - spróbuj ponownie.");
      }
    });
  }

  return (
    <TrackingAuditView
      result={result}
      shop={shop}
      websiteUrl={websiteUrl}
      agency={agency}
      clientSlug={clientSlug}
      pending={pending}
      onCheck={check}
      notice={notice}
    />
  );
}
