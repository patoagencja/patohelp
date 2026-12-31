import { cn } from "@/lib/utils";

/**
 * A count at the end of a menu row ("Do akceptacji  3"). Coral when it asks
 * the viewer to act; a quiet chip when it is only information (the agency
 * waiting on the client). Screen readers hear it after the row's label
 * ("Do akceptacji, do decyzji: 3").
 */
export function NavCount({
  count,
  quiet = false,
  className,
}: {
  count: number;
  quiet?: boolean;
  className?: string;
}) {
  if (count <= 0) return null;
  return (
    <span
      className={cn(
        "grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-bold leading-none tabular-nums",
        quiet ? "bg-chip text-ink-2" : "bg-coral text-coral-foreground",
        className
      )}
    >
      <span aria-hidden>{count > 99 ? "99+" : count}</span>
      <span className="sr-only">{quiet ? `, czeka: ${count}` : `, do decyzji: ${count}`}</span>
    </span>
  );
}
