// What the panel says about its data sources, above every page: one compact
// line (a second, calm one at most), never a wall of errors. The agency gets
// a count and the technical list behind "Szczegóły"; the client a friendly
// sentence with no technical words, and a link to Połączenia only when
// there is something they can do there.
//
// Import-free and pure (the banner component feeds it plain facts and
// renders the lines): the unit tests run it under Node's type stripping.

export interface NoticeFacts {
  agency: boolean;
  /** /<slug>/polaczenia */
  connectionsHref: string;
  /** Sources whose data stopped arriving (not just reconnected). */
  broken: Array<{
    label: string;
    /** The client can help from Połączenia (grant access, make it permanent). */
    clientFixable: boolean;
    /** The client removed our access to some of its accounts. */
    lostByClient: boolean;
    /**
     * Failing on the agency's service-account setup (MCC access, key,
     * admin.google.com): named for the agency, never for the client.
     */
    serviceAccount?: boolean;
  }>;
  /** Reconnected moments ago: the missing days arrive with the next sync. */
  catchingUp: string[];
  /** Working sources that lost access to some accounts (the client's to restore). */
  lost: string[];
  /** Token end dates coming up (the agency sees 14 days ahead, the client 7). */
  expiring: Array<{ label: string; daysLeft: number }>;
  /** Working ad sources with nothing running for days. */
  idle: Array<{ label: string; daysIdle: number }>;
  /** Agency only: working sources where some accounts return an error. */
  partial: string[];
}

export type NoticeIcon = "alert" | "clock" | "refresh" | "pause" | "info";

export interface NoticeLine {
  /** "warning": a subtle amber tint - someone needs to act. "neutral": calm. */
  tone: "warning" | "neutral";
  icon: NoticeIcon;
  text: string;
  link: { href: string; label: string } | null;
  /** The agency's technical list goes under this line ("Szczegóły"). */
  details: boolean;
}

/** "1 dzień", "3 dni". */
const days = (n: number) => `${n} ${n === 1 ? "dzień" : "dni"}`;

/** Polish plural: 1 źródło, 2-4 źródła (but 12-14 źródeł), 5+ źródeł. */
export function sourcesNeedAttention(n: number): string {
  const few = n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14);
  if (n === 1) return "1 źródło danych wymaga uwagi";
  return few ? `${n} źródła danych wymagają uwagi` : `${n} źródeł danych wymaga uwagi`;
}

/** "Meta Ads", "Meta Ads i GA4", "Meta Ads, Google Ads i GA4". */
function list(labels: string[]): string {
  const uniq = Array.from(new Set(labels));
  return uniq.length <= 1 ? uniq.join("") : `${uniq.slice(0, -1).join(", ")} i ${uniq[uniq.length - 1]}`;
}

function idleLine(idle: NoticeFacts["idle"], details: boolean): NoticeLine {
  const longest = Math.max(...idle.map((s) => s.daysIdle));
  return {
    tone: "neutral",
    icon: "pause",
    text: `${list(idle.map((s) => s.label))}: od ${days(longest)} nie wyświetla się żadna reklama - dane spływają normalnie, kampanie są wstrzymane.`,
    link: null,
    details,
  };
}

/** The agency's single line: a count (or the one source by name) + Szczegóły. */
function agencyLines(f: NoticeFacts): NoticeLine[] {
  const connections = { href: f.connectionsHref, label: "Zobacz połączenia" };
  const brokenLabels = f.broken.map((b) => b.label);
  const lost = f.lost.filter((l) => !brokenLabels.includes(l));
  const expiring = f.expiring.filter((e) => !brokenLabels.includes(e.label));
  const attention = Array.from(new Set([...brokenLabels, ...lost, ...expiring.map((e) => e.label)]));
  const anything = attention.length + f.catchingUp.length + f.partial.length + f.idle.length > 0;
  if (!anything) return [];

  if (attention.length) {
    let text: string;
    if (attention.length > 1) text = sourcesNeedAttention(attention.length);
    else if (f.broken[0]?.serviceAccount) {
      text = `${brokenLabels[0]} nie dostarcza danych - konto serwisowe nie ma dostępu albo nie jest ustawione (co zrobić: Szczegóły)`;
    } else if (brokenLabels.length) text = `${brokenLabels[0]} nie dostarcza danych - liczby są niepełne`;
    else if (lost.length) text = `Kaleido stracił dostęp do części kont ${lost[0]}`;
    else text = `Token ${expiring[0].label} wygaśnie za ${days(expiring[0].daysLeft)}`;
    return [{ tone: "warning", icon: "alert", text, link: connections, details: true }];
  }
  if (f.catchingUp.length) {
    return [
      {
        tone: "neutral",
        icon: "refresh",
        text: `${list(f.catchingUp)}: połączone ponownie - brakujące dane dociągniemy przy najbliższej synchronizacji`,
        link: null,
        details: f.partial.length + f.idle.length > 0,
      },
    ];
  }
  if (f.partial.length) {
    return [{ tone: "neutral", icon: "info", text: `${list(f.partial)}: część kont zwraca błąd`, link: connections, details: true }];
  }
  return [idleLine(f.idle, false)];
}

/** The client's line: calm, no technical words, a link only when they can act. */
function clientLines(f: NoticeFacts): NoticeLine[] {
  const fixHere = { href: f.connectionsHref, label: "Zobacz, jak" };
  let first: NoticeLine | null = null;
  if (f.broken.some((b) => b.lostByClient) || f.lost.length) {
    first = {
      tone: "warning",
      icon: "alert",
      text: "Część Waszych kont przestała być dla nas widoczna - dodajcie dostęp ponownie",
      link: fixHere,
      details: false,
    };
  } else if (f.broken.length) {
    first = {
      tone: "neutral",
      icon: "info",
      text: "Część danych może być chwilowo niepełna - już nad tym pracujemy",
      link: f.broken.some((b) => b.clientFixable) ? { href: f.connectionsHref, label: "Zobacz połączenia" } : null,
      details: false,
    };
  } else if (f.expiring.length) {
    const soonest = f.expiring.reduce((a, b) => (b.daysLeft < a.daysLeft ? b : a));
    first = {
      tone: "warning",
      icon: "clock",
      text: `Połączenie z ${soonest.label} wygaśnie za ${days(soonest.daysLeft)} - możecie ustawić je na stałe`,
      link: fixHere,
      details: false,
    };
  } else if (f.catchingUp.length) {
    first = {
      tone: "neutral",
      icon: "refresh",
      text: `Dane z ${list(f.catchingUp)} uzupełnią się w ciągu około 30 minut`,
      link: null,
      details: false,
    };
  }
  const lines = first ? [first] : [];
  // Paused campaigns, so a flat chart doesn't read as a broken panel.
  if (f.idle.length) lines.push(idleLine(f.idle, false));
  return lines;
}

/** Zero, one or two compact lines for the top of the page. */
export function healthNotices(facts: NoticeFacts): NoticeLine[] {
  return facts.agency ? agencyLines(facts) : clientLines(facts);
}
