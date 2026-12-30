"use client";

import { usePathname, useRouter } from "next/navigation";
import { ChevronsUpDown } from "lucide-react";

// Agency-only quick switch between clients, preserving the current sub-page
// (e.g. /dre/reklamy -> /acme/reklamy).
export function ClientSwitcher({
  clients,
  current,
}: {
  clients: Array<{ slug: string; name: string }>;
  current: string;
}) {
  const router = useRouter();
  const pathname = usePathname();

  function onChange(slug: string) {
    if (!slug || slug === current) return;
    const rest = pathname.split("/").slice(2).join("/");
    router.push(`/${slug}${rest ? `/${rest}` : ""}`);
  }

  // A chip like the bar's other controls (44 px, round, no border): the old
  // bordered square box was the one hard edge in the glass bar.
  return (
    <div className="relative">
      <select
        value={current}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Zmień klienta"
        className="h-11 w-full cursor-pointer appearance-none truncate rounded-full border-0 bg-chip bg-none py-0 pl-4 pr-9 text-sm font-medium text-foreground transition-colors duration-200 hover:bg-[var(--chip-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
      >
        {clients.map((c) => (
          <option key={c.slug} value={c.slug}>
            {c.name}
          </option>
        ))}
      </select>
      <ChevronsUpDown
        className="pointer-events-none absolute right-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3"
        aria-hidden
      />
    </div>
  );
}
