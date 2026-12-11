import { cn } from "@/lib/utils";

/** Kicker, section title (h2) and an optional lead line, shared by every section. */
export function SectionIntro({
  id,
  kick,
  title,
  children,
  center = false,
  className,
}: {
  /** The h2's id, for the section's aria-labelledby. */
  id: string;
  kick: string;
  title: React.ReactNode;
  children?: React.ReactNode;
  center?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("max-w-2xl", center && "mx-auto text-center", className)}>
      <p className="kick">{kick}</p>
      <h2
        id={id}
        className="mt-3 text-balance text-[1.95rem] font-light leading-[1.08] tracking-[-0.04em] text-foreground sm:text-[2.6rem]"
      >
        {title}
      </h2>
      {children ? <p className="mt-4 text-pretty text-[16px] leading-relaxed text-ink-2 sm:text-[17px]">{children}</p> : null}
    </div>
  );
}

/** Section wrapper: anchor offset under the sticky header, page gutters, rhythm. */
export function Section({
  id,
  labelledBy,
  className,
  children,
}: {
  id?: string;
  labelledBy: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={labelledBy}
      className={cn("relative mx-auto w-full max-w-6xl scroll-mt-24 px-4 py-16 sm:px-6 sm:py-24", className)}
    >
      {children}
    </section>
  );
}
