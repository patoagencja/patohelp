import {
  Check,
  Clock,
  Film,
  Image as ImageIcon,
  Layers,
  MessageSquareText,
  Monitor,
  RectangleVertical,
  Smartphone,
  Square,
  type LucideIcon,
} from "lucide-react";

import { Pill } from "@/components/ui/pill";
import { PLACEMENT_LABEL, formatBytes, type ApprovalItem, type ApprovalStatus, type Placement } from "@/lib/approvals/rules";
import { cn, formatDateWarsaw } from "@/lib/utils";

// Small pieces the "Do akceptacji" board, its dialogs and forms share.

export const PLACEMENT_ICON: Record<Placement, LucideIcon> = {
  meta_feed: Square,
  meta_stories: Smartphone,
  google_display: Monitor,
};

export const FIELD =
  "w-full rounded-[16px] border border-transparent bg-chip px-4 py-3 text-[15px] leading-relaxed transition-[background-color,box-shadow] placeholder:text-ink-3 hover:bg-[var(--chip-hover)] focus-visible:border-line focus-visible:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 dark:focus-visible:bg-[var(--chip-hover)]";

function sameYear(iso: string): boolean {
  return formatDateWarsaw(iso, "yyyy") === formatDateWarsaw(new Date(), "yyyy");
}

/** "30 gru" (this year) or "30 gru 2025". */
export function day(iso: string): string {
  return formatDateWarsaw(iso, sameYear(iso) ? "d MMM" : "d MMM yyyy");
}

/** "30 gru, 14:05" (this year) or "30 gru 2025". */
export function moment(iso: string): string {
  return formatDateWarsaw(iso, sameYear(iso) ? "d MMM, HH:mm" : "d MMM yyyy");
}

export function batchTitle(b: { batchName: string | null; createdAt: string }): string {
  return b.batchName ?? `Zestaw z ${day(b.createdAt)}`;
}

export function Chip({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return (
    <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-chip px-3 text-[13px] text-ink-2 [&_svg]:h-3.5 [&_svg]:w-3.5">
      <Icon aria-hidden strokeWidth={1.9} />
      {children}
    </span>
  );
}

export function StatusPill({ status }: { status: ApprovalStatus }) {
  if (status === "approved") {
    return (
      <Pill tone="positive">
        <Check aria-hidden strokeWidth={2.4} />
        Zaakceptowane
      </Pill>
    );
  }
  if (status === "changes_requested") {
    return (
      <Pill tone="warning">
        <MessageSquareText aria-hidden strokeWidth={2.2} />
        Poprawki
      </Pill>
    );
  }
  return (
    <Pill tone="neutral">
      <Clock aria-hidden strokeWidth={2.2} />
      Czeka
    </Pill>
  );
}

/** "Wersja 2" next to a title; nothing for a first version. */
export function VersionPill({ version, className }: { version: number; className?: string }) {
  if (version <= 1) return null;
  return (
    <Pill tone="anchor" className={cn("tabular-nums", className)}>
      <Layers aria-hidden strokeWidth={2.2} />
      Wersja {version}
    </Pill>
  );
}

export function MetaChips({ item }: { item: ApprovalItem }) {
  const PlacementIcon = item.placement ? PLACEMENT_ICON[item.placement] : RectangleVertical;
  return (
    <div className="flex flex-wrap gap-1.5">
      <Chip icon={PlacementIcon}>{item.placement ? PLACEMENT_LABEL[item.placement] : "Miejsce emisji dowolne"}</Chip>
      <Chip icon={item.kind === "video" ? Film : ImageIcon}>
        {item.kind === "video" ? "Film" : "Grafika"} · {formatBytes(item.sizeBytes)}
      </Chip>
      <Chip icon={Clock}>wysłane {day(item.createdAt)}</Chip>
    </div>
  );
}

export function Caption({ text }: { text: string }) {
  return (
    <figure className="space-y-2">
      <figcaption className="kick">Tekst reklamy</figcaption>
      <blockquote className="max-h-60 overflow-y-auto whitespace-pre-line rounded-[18px] bg-chip px-4 py-3.5 text-[15px] leading-relaxed text-foreground">
        {text}
      </blockquote>
    </figure>
  );
}
