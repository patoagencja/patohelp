import { Sparkles } from "lucide-react";

import { cn } from "@/lib/utils";

/** The Kaleido mark from the login page: the ink tile with the nav pill's lime dot. */
export function KaleidoLogo({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-[13px] bg-anchor text-anchor-foreground">
        <Sparkles className="h-[17px] w-[17px]" aria-hidden />
        <span aria-hidden className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-anchor-dot" />
      </span>
      <span className="text-[16px] font-semibold tracking-[-0.02em] text-foreground">Kaleido</span>
    </span>
  );
}
