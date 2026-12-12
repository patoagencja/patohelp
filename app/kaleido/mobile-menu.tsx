"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Menu, X } from "lucide-react";

import { iconButton } from "@/components/ui/primitives";

export interface NavLink {
  href: string;
  label: string;
}

/**
 * The section links on phones and tablets: a glass panel under the header.
 * A tap on a link, Escape or a tap outside closes it (Escape hands focus
 * back to the button). The only client JS in the header.
 */
export function MobileMenu({ links, loginHref }: { links: readonly NavLink[]; loginHref: string }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <div className="lg:hidden">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? "Zamknij menu" : "Otwórz menu"}
        onClick={() => setOpen((v) => !v)}
        className={iconButton}
      >
        {open ? <X aria-hidden /> : <Menu aria-hidden />}
      </button>
      {/* Solid, not glass: a backdrop blur inside the header's own blurred
          bar sees only the bar, so the page text showed through the links. */}
      <div
        id={panelId}
        ref={panelRef}
        hidden={!open}
        className="absolute inset-x-0 top-[calc(100%+0.5rem)] rounded-[28px] border border-line bg-popover p-2 text-popover-foreground shadow-raised"
      >
        <nav aria-label="Sekcje strony">
          <ul className="flex flex-col">
            {links.map((link) => (
              <li key={link.href}>
                <a
                  href={link.href}
                  onClick={close}
                  className="flex min-h-12 items-center rounded-2xl px-4 text-[16px] font-medium text-foreground transition-colors hover:bg-chip"
                >
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="mt-1 border-t border-line pt-1 sm:hidden">
          <a
            href={loginHref}
            className="flex min-h-12 items-center rounded-2xl px-4 text-[16px] font-medium text-foreground transition-colors hover:bg-chip"
          >
            Zaloguj
          </a>
        </div>
      </div>
    </div>
  );
}
