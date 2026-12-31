import type { ReactNode } from "react";
import { formatInTimeZone } from "date-fns-tz";
import {
  ArrowRight,
  ChevronDown,
  CircleCheck,
  CircleHelp,
  CircleX,
  Globe,
  Info,
  Loader2,
  ScanSearch,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Pill, type PillProps } from "@/components/ui/pill";
import type { AuditCheck, AuditResult, CheckStatus, LeakEstimate } from "@/lib/tracking-audit/assess";
import { cn, formatNumberPL } from "@/lib/utils";

// "Audyt mierzenia" card, presentational: every state (not checked yet,
// checking, all good, things to fix, site unreachable) from props, so the
// interactive wrapper on the Witryna page and the design fixtures render the
// same thing. Grouped by what the reader has to do - fix, check by hand,
// nothing - rather than by where the check looked: what works folds away
// once there is something to fix. The shop's leak estimate sits on top.
// `lang` is for the public demo's English (the result itself comes translated).

type Lang = "pl" | "en";

const STATUS_EN: Record<CheckStatus, string> = { bad: "Urgent", warn: "To fix", unknown: "To check", ok: "Works" };
const statusLabel = (s: CheckStatus, lang: Lang) => (lang === "en" ? STATUS_EN[s] : STATUS[s].label);

const STATUS: Record<
  CheckStatus,
  { label: string; icon: LucideIcon; tone: NonNullable<PillProps["tone"]>; badge: string; order: number }
> = {
  bad: { label: "Pilne", icon: CircleX, tone: "negative", badge: "bg-negative-soft text-negative", order: 0 },
  warn: { label: "Do poprawy", icon: TriangleAlert, tone: "warning", badge: "bg-warning-soft text-warning", order: 1 },
  unknown: { label: "Do sprawdzenia", icon: CircleHelp, tone: "neutral", badge: "bg-chip text-ink-2", order: 2 },
  ok: { label: "Działa", icon: CircleCheck, tone: "positive", badge: "bg-positive-soft text-positive", order: 3 },
};

const bySeverity = (a: AuditCheck, b: AuditCheck) => STATUS[a.status].order - STATUS[b.status].order;

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function checkedAtText(iso: string): string {
  try {
    return formatInTimeZone(new Date(iso), "Europe/Warsaw", "d.MM, HH:mm");
  } catch {
    return "";
  }
}

function CheckRow({ check, compact = false, lang }: { check: AuditCheck; compact?: boolean; lang: Lang }) {
  const s = STATUS[check.status];
  const Icon = s.icon;
  return (
    <li className={cn("flex gap-3", compact ? "py-2.5" : "py-3.5")}>
      <span
        className={cn(
          "grid shrink-0 place-items-center rounded-full",
          compact ? "mt-px h-6 w-6" : "mt-0.5 h-8 w-8",
          s.badge
        )}
      >
        <Icon className={compact ? "h-3.5 w-3.5" : "h-[18px] w-[18px]"} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h4 className="text-[15px] font-medium leading-snug text-foreground">{check.title}</h4>
          {/* The group heading already says "Działa" for compact rows. */}
          {compact ? null : <Pill tone={s.tone}>{statusLabel(check.status, lang)}</Pill>}
        </div>
        <p className="mt-1 text-sm leading-relaxed text-ink-2">{check.summary}</p>
        {check.fix ? (
          <p className="mt-2 rounded-[14px] bg-chip px-3 py-2 text-sm leading-relaxed text-foreground">
            <span className="font-medium">
              {lang === "en"
                ? check.status === "unknown"
                  ? "What to check: "
                  : "What to do: "
                : check.status === "unknown"
                  ? "Co sprawdzić: "
                  : "Co zrobić: "}
            </span>
            {check.fix}
          </p>
        ) : null}
        {check.detail ? <p className="mt-1.5 break-words text-xs text-ink-3">{check.detail}</p> : null}
      </div>
    </li>
  );
}

function Group({ title, checks, lang }: { title: string; checks: readonly AuditCheck[]; lang: Lang }) {
  if (!checks.length) return null;
  return (
    <section className="mt-6 min-w-0">
      <h3 className="border-b border-hairline pb-2 text-sm font-medium text-foreground">
        {title} <span className="font-normal text-ink-3">· {checks.length}</span>
      </h3>
      <ul className="divide-y divide-hairline">
        {checks.map((c) => (
          <CheckRow key={c.id} check={c} lang={lang} />
        ))}
      </ul>
    </section>
  );
}

/** What works: open when it is everything, folded under the problems otherwise. */
function WorkingGroup({ checks, folded, lang }: { checks: readonly AuditCheck[]; folded: boolean; lang: Lang }) {
  if (!checks.length) return null;
  const works = statusLabel("ok", lang);
  const list = (
    <ul className="divide-y divide-hairline">
      {checks.map((c) => (
        <CheckRow key={c.id} check={c} compact lang={lang} />
      ))}
    </ul>
  );
  if (!folded) {
    return (
      <section className="mt-6 min-w-0">
        <h3 className="border-b border-hairline pb-2 text-sm font-medium text-foreground">
          {works} <span className="font-normal text-ink-3">· {checks.length}</span>
        </h3>
        {list}
      </section>
    );
  }
  return (
    <details className="group mt-6 min-w-0">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 border-b border-hairline pb-2 text-sm font-medium text-foreground marker:hidden [&::-webkit-details-marker]:hidden">
        <ChevronDown className="h-4 w-4 shrink-0 text-ink-3 transition-transform group-open:rotate-180" aria-hidden />
        <span className="shrink-0 whitespace-nowrap">
          {works} <span className="font-normal text-ink-3">· {checks.length}</span>
        </span>
        <span className="hidden min-w-0 truncate font-normal text-ink-3 sm:block">{checks.map((c) => c.title).join(", ")}</span>
      </summary>
      {list}
    </details>
  );
}

function Stat({
  label,
  value,
  note,
  share,
  emphasis,
}: {
  label: string;
  value: string;
  note?: string | null;
  /** 0..1: a thin bar under the number (coverage of the shop's orders). */
  share?: number | null;
  emphasis?: boolean;
}) {
  return (
    <div className={cn("min-w-0 rounded-[20px] p-3.5 sm:p-4", emphasis ? "bg-lime-soft" : "bg-chip")}>
      <p className="text-xs leading-snug text-ink-2">{label}</p>
      <p className="mt-1 text-2xl font-medium tabular-nums tracking-[-0.02em] text-foreground">{value}</p>
      {share != null ? (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-foreground/10" aria-hidden>
          <div className="h-full rounded-full bg-foreground/60" style={{ width: `${Math.min(100, Math.max(2, share * 100))}%` }} />
        </div>
      ) : null}
      {note ? <p className="mt-1.5 text-xs leading-snug text-ink-3">{note}</p> : null}
    </div>
  );
}

const pctText = (share: number) => `${Math.round(share * 100)}%`;

// A platform's attributed purchases: part of the shop's orders is normal,
// more than all of them is the double counting the checks below explain.
function claimNote(share: number | null, lang: Lang): string | null {
  if (share === null) return null;
  if (lang === "en") return share > 1.1 ? `${pctText(share)} - more than the shop's orders` : `${pctText(share)} - only purchases after ads`;
  return share > 1.1 ? `${pctText(share)} - więcej niż sklep miał zamówień` : `${pctText(share)} - tylko zakupy po reklamach`;
}

function EstimateBlock({ estimate, lang }: { estimate: LeakEstimate; lang: Lang }) {
  const en = lang === "en";
  const share = (n: number | null) => (n === null || estimate.shopOrders <= 0 ? null : n / estimate.shopOrders);
  const ga4Share = share(estimate.ga4Purchases);
  const metaShare = share(estimate.metaPurchases);
  const googleShare = share(estimate.googlePurchases);
  return (
    <div className="mt-5">
      <p className="text-xs text-ink-3">
        {en ? "The shop's orders vs what the tools see" : "Zamówienia ze sklepu kontra to, co widzą narzędzia"} ·{" "}
        <span className="whitespace-nowrap">
          {estimate.days} {en ? (estimate.days === 1 ? "day" : "days") : estimate.days === 1 ? "dzień" : "dni"}
        </span>
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Stat
          label={en ? "Orders in the shop" : "Zamówienia w sklepie"}
          value={formatNumberPL(estimate.shopOrders)}
          note={en ? "all of them, unpaid ones included" : "wszystkie, łącznie z nieopłaconymi"}
        />
        {estimate.ga4Purchases !== null ? (
          <Stat
            label={en ? "GA4 sees" : "GA4 widzi"}
            value={formatNumberPL(estimate.ga4Purchases)}
            share={ga4Share}
            note={ga4Share !== null ? `${pctText(ga4Share)} ${en ? "of orders" : "zamówień"}` : null}
            emphasis
          />
        ) : null}
        {estimate.metaPurchases !== null ? (
          <Stat
            label={en ? "Meta claims" : "Meta przypisuje sobie"}
            value={formatNumberPL(estimate.metaPurchases)}
            note={claimNote(metaShare, lang)}
          />
        ) : null}
        {estimate.googlePurchases !== null ? (
          <Stat
            label={en ? "Google Ads claims" : "Google Ads przypisuje sobie"}
            value={formatNumberPL(estimate.googlePurchases)}
            note={claimNote(googleShare, lang)}
          />
        ) : null}
      </div>
    </div>
  );
}

function Notice({ tone, icon: Icon, children }: { tone: "warning" | "chip"; icon: LucideIcon; children: ReactNode }) {
  return (
    <div
      className={cn(
        "mt-5 flex items-start gap-2.5 rounded-[16px] px-3.5 py-3 text-sm leading-relaxed text-foreground",
        tone === "warning" ? "bg-warning-soft" : "bg-chip"
      )}
    >
      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", tone === "warning" ? "text-warning" : "text-ink-2")} aria-hidden />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function InlineLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      className="inline-flex items-center gap-1 font-medium text-foreground underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground"
    >
      {children}
      <ArrowRight className="h-3.5 w-3.5" aria-hidden />
    </a>
  );
}

function Counts({ checks, lang }: { checks: readonly AuditCheck[]; lang: Lang }) {
  const order: CheckStatus[] = ["bad", "warn", "unknown", "ok"];
  const dot: Record<CheckStatus, string> = {
    bad: "bg-negative",
    warn: "bg-warning-fill",
    unknown: "bg-chart-muted",
    ok: "bg-positive",
  };
  const items = order
    .map((s) => ({ s, n: checks.filter((c) => c.status === s).length }))
    .filter((x) => x.n > 0);
  return (
    <ul className="mt-3 flex flex-wrap gap-1.5" aria-label={lang === "en" ? "Summary" : "Podsumowanie"}>
      {items.map(({ s, n }) => (
        <li key={s} className="inline-flex items-center gap-2 rounded-full bg-chip py-1 pl-2.5 pr-3 text-[13px] font-medium text-foreground">
          <span className={cn("h-2 w-2 rounded-full", dot[s])} aria-hidden />
          {statusLabel(s, lang)}: {n}
        </li>
      ))}
    </ul>
  );
}

export interface TrackingAuditViewProps {
  result: AuditResult | null;
  /** Shop client (purchases compared); engagement clients see visits and key events only. */
  shop: boolean;
  /** The stored website (for the "not checked yet" state). */
  websiteUrl: string | null;
  agency: boolean;
  clientSlug: string;
  pending?: boolean;
  onCheck?: () => void;
  /** One line under the button (e.g. "kolejne sprawdzenie za 7 min"). */
  notice?: string | null;
  lang?: Lang;
}

export function TrackingAuditView({
  result,
  shop,
  websiteUrl,
  agency,
  clientSlug,
  pending = false,
  onCheck,
  notice,
  lang = "pl",
}: TrackingAuditViewProps) {
  const en = lang === "en";
  const host = hostOf(result ? result.website.finalUrl ?? result.website.url : websiteUrl);
  const checks = result ? [...result.checks].sort(bySeverity) : [];
  const toFix = checks.filter((c) => c.status === "bad" || c.status === "warn");
  const toCheck = checks.filter((c) => c.status === "unknown");
  const working = checks.filter((c) => c.status === "ok");
  const settings = `/${clientSlug}/settings`;

  const button = (
    <Button
      type="button"
      size="pill"
      variant={result ? "chip" : "default"}
      className="gap-1.5"
      onClick={onCheck}
      disabled={pending}
      aria-describedby={notice ? "tracking-audit-notice" : undefined}
    >
      {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ScanSearch className="h-4 w-4" aria-hidden />}
      {en ? (pending ? "Checking…" : result ? "Check again" : "Check") : pending ? "Sprawdzam…" : result ? "Sprawdź ponownie" : "Sprawdź"}
    </Button>
  );

  return (
    <Card data-present-hide className="p-6 sm:p-[28px_30px]">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="kick">{en ? "Tracking audit" : "Audyt mierzenia"}</p>
          <h2 className="mt-2 text-[22px] font-medium leading-tight tracking-[-0.03em] text-foreground">
            {result ? result.headline : en ? "Does tracking work?" : "Czy mierzenie działa?"}
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-2">
            {result
              ? result.subline
              : en
                ? shop
                  ? "One click checks the site's code and the data we already have: the Google tag (GA4), the Meta pixel, cookie consent and how many orders GA4 and Meta miss. It says what to fix."
                  : "One click checks the site's code and the data we already have: the Google tag (GA4), the Meta pixel, cookie consent and whether visits and key events reach GA4. It says what to fix."
                : shop
                  ? "Jedno kliknięcie sprawdza kod strony i dane, które już mamy: tag Google (GA4), piksel Meta, zgody na cookies i ile zamówień nie widzą GA4 i Meta. Powie, co poprawić."
                  : "Jedno kliknięcie sprawdza kod strony i dane, które już mamy: tag Google (GA4), piksel Meta, zgody na cookies oraz to, czy wizyty i zdarzenia kluczowe spływają do GA4. Powie, co poprawić."}
          </p>
          {result ? <Counts checks={result.checks} lang={lang} /> : null}
        </div>
        <div className="flex shrink-0 flex-col items-start gap-1.5 sm:items-end">
          {button}
          {result ? (
            <p className="text-xs text-ink-3">
              {en ? "Checked" : "Sprawdzono"} {checkedAtText(result.checkedAt)}
            </p>
          ) : null}
          {notice ? (
            <p id="tracking-audit-notice" className="max-w-[16rem] text-xs text-ink-2 sm:text-right" role="status">
              {notice}
            </p>
          ) : null}
        </div>
      </div>

      <div aria-live="polite" aria-busy={pending} className={cn("transition-opacity", pending && result && "opacity-60")}>
        {pending && !result ? (
          <p className="mt-5 flex items-center gap-2 text-sm text-ink-2">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            {en ? "Checking the site and the data - this takes up to a dozen seconds or so." : "Sprawdzamy stronę i dane - to potrwa do kilkunastu sekund."}
          </p>
        ) : null}

        {!result && !pending ? (
          <div className="mt-5 flex flex-col gap-3">
            <ul className="flex flex-wrap gap-1.5">
              {(en
                ? [
                    "Google tag (GA4)",
                    "Meta pixel",
                    "Consent (Consent Mode)",
                    "Visits and events in GA4",
                    ...(shop ? ["Orders: shop vs GA4, Meta and Google Ads"] : []),
                  ]
                : [
                    "Tag Google (GA4)",
                    "Piksel Meta",
                    "Zgody (Consent Mode)",
                    "Wizyty i zdarzenia w GA4",
                    ...(shop ? ["Zamówienia: sklep vs GA4, Meta i Google Ads"] : []),
                  ]
              ).map((t) => (
                <li key={t} className="rounded-full bg-chip px-3 py-1 text-[13px] text-foreground">
                  {t}
                </li>
              ))}
            </ul>
            <p className="flex items-center gap-1.5 text-xs text-ink-3">
              <Globe className="h-3.5 w-3.5" aria-hidden />
              {en
                ? host
                  ? `We'll check ${host}`
                  : "The panel doesn't know the site's address - we'll check the data only."
                : host
                  ? `Sprawdzimy stronę ${host}`
                  : "Panel nie zna adresu strony - sprawdzimy tylko dane."}
            </p>
          </div>
        ) : null}

        {result ? (
          <>
            {result.website.url === null ? (
              <Notice tone="chip" icon={Globe}>
                {en
                  ? "The panel doesn't know the site's address, so we checked the data only."
                  : "Panel nie zna adresu strony, więc sprawdziliśmy tylko dane."}{" "}
                {agency ? (
                  <InlineLink href={`${settings}#wyglad`}>{en ? "Add it in Settings" : "Wpisz adres w Ustawieniach"}</InlineLink>
                ) : en ? (
                  "Ask your agency contact to add it."
                ) : (
                  "Poproś opiekuna w agencji o jego wpisanie."
                )}
              </Notice>
            ) : result.website.error ? (
              <Notice tone="warning" icon={TriangleAlert}>
                <span className="font-medium">
                  {en ? `Couldn't check ${host}.` : `Nie udało się sprawdzić strony ${host}.`}
                </span>{" "}
                {result.website.error}
              </Notice>
            ) : null}

            {result.estimate && result.estimate.shopOrders > 0 ? <EstimateBlock estimate={result.estimate} lang={lang} /> : null}
            {result.estimateNote ? (
              <Notice tone="chip" icon={Info}>
                {result.estimateNote}{" "}
                {agency && !result.estimate ? <InlineLink href={`${settings}#sprzedaz-sklepu`}>Ustawienia sklepu</InlineLink> : null}
              </Notice>
            ) : null}

            <Group title={en ? "To fix" : "Do poprawy"} checks={toFix} lang={lang} />
            <Group title={en ? "To check by hand" : "Do sprawdzenia ręcznie"} checks={toCheck} lang={lang} />
            <WorkingGroup checks={working} folded={toFix.length + toCheck.length > 0} lang={lang} />

            <div className="mt-5 space-y-1 text-xs leading-relaxed text-ink-3">
              {result.website.notes.map((n) => (
                <p key={n} className="flex items-start gap-1.5">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  {n}
                </p>
              ))}
              <p>
                {host && !result.website.error ? (
                  <>
                    {en ? "Site" : "Strona"}: {host}
                    {result.website.platform ? ` (${result.website.platform})` : ""} ·{" "}
                  </>
                ) : null}
                {en
                  ? "Data: the last 14 full days. We check the homepage's code as the server sends it - tags added later by Google Tag Manager or the cookie banner may not be in it, then the data decides."
                  : "Dane: ostatnie 14 pełnych dni. Sprawdzamy kod strony głównej tak, jak przychodzi z serwera - tagów dodawanych później przez Google Tag Manager albo baner zgód może w nim nie być, wtedy rozstrzygają dane."}
              </p>
            </div>
          </>
        ) : null}
      </div>
    </Card>
  );
}
