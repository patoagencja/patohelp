"use client";

import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

import { DEMO_EMBED_SRC } from "./demo-links";

/** The frame loads only from this width up; phones get a screenshot and a button instead. */
const DESKTOP = "(min-width: 1024px)";

/**
 * The public demo, live and clickable, inside the landing page's window
 * frame. The iframe is created only when the frame comes near the viewport
 * on a desktop-wide screen (the demo is a whole app; a visitor who never
 * scrolls here shouldn't load it), and `placeholder` - a screenshot of the
 * same screen - shows until the demo has loaded, or for good without JS.
 */
export function LiveDemoFrame({ placeholder, className }: { placeholder: React.ReactNode; className?: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof IntersectionObserver === "undefined") return;
    const desktop = window.matchMedia(DESKTOP);
    // A hidden box (phones: display none) never intersects, so a phone
    // never loads the demo; a window widened later still can.
    const io = new IntersectionObserver(
      (entries) => {
        if (!desktop.matches || !entries.some((e) => e.isIntersecting)) return;
        setMounted(true);
        io.disconnect();
      },
      { rootMargin: "600px 0px" }
    );
    io.observe(box);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={boxRef} className={cn("relative overflow-hidden", className)}>
      <div
        aria-hidden={loaded || undefined}
        className={cn(
          "absolute inset-0 transition-opacity duration-500 motion-reduce:transition-none",
          loaded && "pointer-events-none opacity-0"
        )}
      >
        {placeholder}
      </div>
      {mounted ? (
        <iframe
          src={DEMO_EMBED_SRC}
          title="Demo panelu Kaleido na przykładowym sklepie Mediaspec"
          loading="lazy"
          allow="fullscreen"
          onLoad={() => setLoaded(true)}
          className={cn(
            "absolute inset-0 h-full w-full border-0 bg-transparent transition-opacity duration-500 motion-reduce:transition-none",
            loaded ? "opacity-100" : "opacity-0"
          )}
        />
      ) : null}
    </div>
  );
}
