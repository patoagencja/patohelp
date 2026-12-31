"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";

import { useModalFocus } from "@/components/dashboard/use-modal-focus";
import { cn } from "@/lib/utils";

/**
 * The tab's modal frame: a sheet from the bottom on phones, a centred panel
 * from sm up, with the page behind locked and dimmed. Focus moves in, Tab
 * stays inside, Escape and a click outside close it.
 */
export function ModalShell({
  labelledBy,
  onClose,
  className,
  closeLabel = "Zamknij",
  /** Keeps the modal open (a request in flight): no Escape, no outside click. */
  locked = false,
  children,
}: {
  labelledBy: string;
  onClose: () => void;
  className?: string;
  closeLabel?: string;
  locked?: boolean;
  children: React.ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const close = () => {
    if (!locked) onClose();
  };
  useModalFocus(panelRef, true, close, closeRef);
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 !m-0 flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={close}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
    >
      <div
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-[28px] bg-background shadow-raised animate-in fade-in-0 zoom-in-95 duration-150 motion-reduce:animate-none sm:rounded-glass",
          className
        )}
      >
        <button
          ref={closeRef}
          type="button"
          onClick={close}
          disabled={locked}
          aria-label={closeLabel}
          className="glass-tip absolute right-3 top-3 z-10 grid h-11 w-11 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <X className="h-[18px] w-[18px]" aria-hidden />
        </button>
        {children}
      </div>
    </div>
  );
}
