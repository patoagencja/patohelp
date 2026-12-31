import type { Burnout } from "../alerts/burnout";
import type { CostSpike } from "../alerts/cost-spikes";
import type { WasteEntry, WasteResult } from "../budget-waste/analyze";
import type { CauseId, DropCause, DropDiagnosis, DropKey, TrackingKind } from "../diagnose/drop";
import type { AuditCheck, AuditResult, CheckId } from "../tracking-audit/assess";
import type { Recap, RecapAlertNote, RecapFact } from "../visits/recap";

// The demo's English (?lang=en) for the assistant cards whose words come
// out of Polish-only rules: the burned-out creative and cost spike alerts,
// "Dlaczego spadło?", "Gdzie przepalamy budżet", the "since your last visit"
// strip and the tracking audit. Like the demo's other English
// (lib/demo/alerts.ts), it reads the Polish result - its numbers and which
// rule spoke - and says the same in English; numbers keep the demo's Polish
// formatting ("1 240 zł", "4,33 zł"), as the rest of the English demo does.
// A sentence it doesn't recognise falls back to a plain English line, never
// to Polish. Pure and import-free apart from types: the unit tests run it.

const NBSP = "\u00a0";
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKDAYS_PLURAL = WEEKDAYS.map((d) => `${d}s`);
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/** "a, b and c". */
function joinEn(items: string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function groupNumber(n: number): string {
  const r = Math.round(n);
  return `${r < 0 ? "-" : ""}${String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP)}`;
}

/** Whole złote: "1 240 zł". */
const zl = (grosze: number) => `${groupNumber(grosze / 100)}${NBSP}zł`;

/** Złote with grosze: "4,33 zł". */
function zl2(grosze: number): string {
  const r = Math.round(Math.abs(grosze));
  return `${grosze < 0 ? "-" : ""}${groupNumber(Math.floor(r / 100))},${String(r % 100).padStart(2, "0")}${NBSP}zł`;
}

/** A unit price as the budget card shows it: grosze under 10 zł, whole złote above. */
const price = (grosze: number) => (grosze >= 1_000 ? zl(grosze) : zl2(grosze));

/** 0.0192 -> "1,92%". */
const rate = (r: number) => `${(r * 100).toFixed(2).replace(".", ",")}%`;

const plural = (n: number, one: string, many: string) => (Math.abs(Math.round(n)) === 1 ? one : many);

/** Polish quotes to English ones: „x” -> “x”. */
const quotes = (s: string) => s.replace(/„/g, "\u201c").replace(/”/g, "\u201d");

/** "3 godz. 20 min" -> "3 h 20 min". */
const duration = (s: string) => s.replace(/godz\./g, "h");

// ---- alerts -------------------------------------------------------------------

type AlertCopy = { metric: string; title: string; description: string; why: string; action: string };

/** The cost spike card in English, from the detector's own numbers. */
export function costCopyEn(s: CostSpike): AlertCopy {
  const p = Math.round(Math.abs(s.change) * 100);
  const n = s.dates.length;
  const lead = s.capped || n >= 7 ? "For a week" : `For ${n} days`;
  const subject = s.metric === "cpc" ? `a click in this campaign has cost ${p}% more` : `impressions in this campaign have been ${p}% pricier`;
  const on = n >= 7 ? "" : n >= 4 ? " on these weekdays" : ` on ${joinEn(s.dates.map((d) => WEEKDAYS_PLURAL[weekday(d)]))}`;
  const when = n >= 7 ? "Over the last week" : n >= 4 ? `Over the last ${n} days` : `On ${joinEn(s.dates.map((d) => WEEKDAYS[weekday(d)]))}`;
  const figures =
    s.metric === "cpc"
      ? `a click cost ${zl2(s.actual)} on average, usually ${zl2(s.usual)} on these days`
      : `a thousand impressions cost ${zl2(s.actual)} on average, usually ${zl2(s.usual)} on these days`;
  const what = s.metric === "cpc" ? "clicks" : "impressions";
  const moved = s.usualUnits > 0 ? s.units / s.usualUnits - 1 : 0;
  const volume =
    moved < -0.15
      ? `There were fewer ${what}: ${groupNumber(s.units)} vs about ${groupNumber(s.usualUnits)}.`
      : moved > 0.15
        ? `There were slightly more ${what}: ${groupNumber(s.units)} vs about ${groupNumber(s.usualUnits)}.`
        : `About as many ${what}: ${groupNumber(s.units)} vs about ${groupNumber(s.usualUnits)}.`;
  const ctrFromTo =
    s.ctrActual !== null && s.ctrUsual !== null ? ` (the click-through rate fell from ${rate(s.ctrUsual)} to ${rate(s.ctrActual)})` : "";
  const views = s.cpmChange !== null ? ` (by ${Math.round(Math.abs(s.cpmChange) * 100)}%)` : "";
  const action: Record<CostSpike["hint"], string> = {
    "ads-weaker": `The ads get clicked less often${ctrFromTo}, so every click costs more. We're checking the creatives and who sees them, and will prepare new ones if needed.`,
    auction: `Impressions themselves are getting pricier${views} while the click-through rate holds, so there's more competition in the auctions (typical before holidays and in season). We're checking bids and audiences, and may move part of the budget to cheaper campaigns.`,
    both: `Impressions are getting pricier${views} and the ads get clicked less often${ctrFromTo}. We're checking the creatives, the bids and the competition in the auctions.`,
    views: "We're checking whether the audience got narrower, the bids changed or the auctions got more crowded (e.g. before holidays). If needed, we'll widen the audience or move the budget.",
    unclear: "We're checking the campaign's changes over the last days (bids, budget, audiences) and the competition in the auctions.",
  };
  return {
    metric: s.metric === "cpc" ? "CPC" : "CPM",
    title: `${lead} ${subject} than usual${on}`,
    description: `${when}: ${figures}. ${volume}`,
    why: `${s.metric === "cpc" ? "The same budget buys fewer clicks, so fewer people reach the website." : "The same money shows the ads to fewer people."} Not one pricier day: each of them was clearly pricier than the same weekday over the previous 4 weeks.`,
    action: action[s.hint],
  };
}

const freqText = (f: number) => f.toFixed(1).replace(".", ",");

/** The burned-out creative card in English. */
export function burnoutCopyEn(b: Burnout, adsetName: string): AlertCopy {
  return {
    metric: "Creative",
    title: `Time for a new creative in the ad set \u201c${adsetName}\u201d`,
    description:
      `For ${b.days} days people have been seeing these ads more and more often ` +
      `(from ${freqText(b.frequencyFrom)} to ${freqText(b.frequencyTo)} times a day) ` +
      `and clicking them less and less (click-through rate from ${rate(b.ctrFrom)} to ${rate(b.ctrTo)}).`,
    why:
      "The ad has worn out: the same people see it again and again and click it less and less, so every click costs more. " +
      "Not one weaker day: the click-through rate fell day after day and is clearly lower than a week earlier.",
    action:
      "We're preparing a new creative for this ad set (an image or a video with new copy) and will switch the current one off " +
      "once the new one works. We'll also check whether the audience isn't too small for this budget.",
  };
}

// ---- "Dlaczego spadło?" ---------------------------------------------------------

const SUBJECT: Record<DropKey, (p: number) => string> = {
  sales: (p) => `sales were ${p}% lower`,
  orders: (p) => `there were ${p}% fewer orders`,
  sessions: (p) => `there were ${p}% fewer website visits`,
  clicks: (p) => `there were ${p}% fewer ad clicks`,
};

function countOf(key: DropKey, n: number): string {
  switch (key) {
    case "sales":
      return `${zl(n)} in sales`;
    case "orders":
      return `${groupNumber(n)} ${plural(n, "order", "orders")}`;
    case "sessions":
      return `${groupNumber(n)} ${plural(n, "visit", "visits")}`;
    case "clicks":
      return `${groupNumber(n)} ${plural(n, "click", "clicks")}`;
  }
}

const PL_WEEKDAYS = ["w niedziele", "w poniedziałki", "we wtorki", "w środy", "w czwartki", "w piątki", "w soboty"];

/** "w środy" -> "on Wednesdays", "w te dni" -> "on those days". */
function whenEn(pl: string): string {
  const i = PL_WEEKDAYS.indexOf(pl.trim());
  return i >= 0 ? `on ${WEEKDAYS_PLURAL[i]}` : "on those days";
}

const CAUSE: Record<Exclude<CauseId, "tracking">, { title: string; short: string; action: string }> = {
  spend: { title: "Ads spent less", short: "lower spend", action: "We're checking budgets, limits and paused campaigns." },
  cpm: { title: "Pricier impressions", short: "pricier impressions", action: "We're checking auction competition, audiences and bids." },
  ctr: { title: "Lower click-through rate", short: "lower click-through rate", action: "We're checking the creatives, copy and audience targeting." },
  fatigue: { title: "Ad fatigue", short: "ad fatigue", action: "Time for new creatives or a wider audience." },
  mix: { title: "Fewer visits from outside the ads", short: "fewer visits from outside the ads", action: "We're checking the traffic sources in Analytics and the visibility on Google." },
  cr: { title: "Lower shop conversion", short: "lower conversion", action: "We're checking the product pages, prices, availability and the cart." },
  aov: { title: "Smaller baskets", short: "smaller baskets", action: "We're checking promotions, free delivery and what sells best." },
};

const TRACKING: Record<TrackingKind, { title: string; short: string; action: string }> = {
  site: { title: "The website was down", short: "website outage", action: "We're checking the server and hosting so the outage doesn't happen again." },
  ga4: { title: "Analytics wasn't counting visits", short: "Analytics tracking gap", action: "We're checking the Google tag (gtag / GTM) on the site." },
  checkout: { title: "The cart or payments weren't working", short: "cart or payments outage", action: "We're checking the cart and the payment gateway." },
  "shop-feed": { title: "The shop wasn't sending orders", short: "gap in the shop's data", action: "We're checking the job that sends the shop's sales to the panel." },
  incomplete: { title: "Yesterday's data is still incomplete", short: "incomplete data for yesterday", action: "We're refreshing the data and, if that doesn't help, checking the connection." },
  visits: { title: "Tracking or the website", short: "tracking or the website", action: "We're checking the Google tag on the site and whether it opens from the ads." },
  orders: { title: "The cart or purchase tracking", short: "the cart or purchase tracking", action: "We're checking the cart, payments and the purchase event in Analytics." },
};

const FALLBACK_EVIDENCE: Record<string, string> = {
  spend: "Ad spend was clearly lower than usual on these days.",
  cpm: "Impressions cost clearly more than usual - the same money reaches fewer people.",
  ctr: "Fewer ad impressions ended in a click than usual.",
  fatigue: "On Meta the same people saw the ads more often than usual, while fewer of them clicked.",
  mix: "Visits fell more than ad clicks - fewer people came from search, directly or from social media.",
  cr: "A smaller share of visits ended in an order than usual.",
  aov: "The average order was clearly smaller than usual.",
  tracking: "The data points to a tracking or website problem in this window.",
};

/** The part in brackets at the end of a short label: "mniejsze wydatki (−44%)" -> " (−44%)". */
function bracket(s: string): string {
  const m = /\(([^()]*)\)\s*$/.exec(s);
  return m ? ` (${m[1].replace(/^częstotliwość /, "frequency ")})` : "";
}

/** "6 godz. 45 min (17.03, 10:50–17:35)" / "Od 17.03, 13:20" at the head of an outage line. */
function outageHead(pl: string): { when: string; rest: string } | null {
  const m = /^Przez (.+?) \((.+?)\) (.+)$/.exec(pl);
  if (m) return { when: `For ${duration(m[1])} (${m[2]})`, rest: m[3] };
  const o = /^Od (\S+, \d{1,2}:\d{2}) (.+)$/.exec(pl);
  return o ? { when: `Since ${o[1]}`, rest: o[2] } : null;
}

function campaignNote(pl: string): string {
  const one = /Kampania „(.+?)” nic nie wydała/.exec(pl);
  if (one) return ` The campaign \u201c${one[1]}\u201d spent nothing – it's paused or ran out of budget.`;
  const many = /Kampanie (.+) nic nie wydały/.exec(pl);
  if (many) {
    const names = quotes(many[1]).replace(/ i jeszcze (\d+)$/, " and $1 more").replace(/ i (?=\u201c)/, " and ");
    return ` The campaigns ${names} spent nothing – they're paused or ran out of budget.`;
  }
  const cut = /Najwięcej ubyło w kampanii „(.+?)” \((.+?)\)\./.exec(pl);
  return cut ? ` The campaign \u201c${cut[1]}\u201d lost the most (${cut[2]}).` : "";
}

const firstNumber = (s: string) => /[\d\u00a0 ,]*\d/.exec(s)?.[0].trim() ?? s;

function evidenceEn(c: DropCause): string {
  const e = c.evidence;
  let m: RegExpExecArray | null;
  switch (c.id) {
    case "spend":
      m = /^Na reklamy poszło (.+?), a zwykle (.+?) ok\. (.+?) \((.+?)\)\.(.*)$/.exec(e);
      if (m) return `${m[1]} went to ads, usually about ${m[3]} ${whenEn(m[2])} (${m[4]}).${campaignNote(m[5])}`;
      break;
    case "cpm":
      m = /^Tysiąc wyświetleń reklam kosztował (.+?) zamiast zwykłych ok\. (.+?) \((.+?)\)/.exec(e);
      if (m) return `A thousand ad impressions cost ${m[1]} instead of the usual ${m[2]} (${m[3]}) – the same money reaches fewer people.`;
      break;
    case "fatigue":
      m = /średnio (.+?) dziennie zamiast zwykłych ok\. (.+?) \((.+?)\), a klikalność spadła o (.+?) -/.exec(e);
      if (m) return `On Meta the same person saw the ads ${firstNumber(m[1])} times a day on average instead of the usual ${m[2]} (${m[3]}), and the click-through rate fell by ${m[4]} – people already know these creatives.`;
      break;
    case "ctr":
      m = /^Kliknięciem kończyło się (.+?) wyświetleń reklam zamiast zwykłych (.+?) \((.+?)\)\./.exec(e);
      if (m) return `${m[1]} of ad impressions ended in a click instead of the usual ${m[2]} (${m[3]}).`;
      break;
    case "mix": {
      const share = /Zwykle dają ok\. (\d+)% ruchu\./.exec(e);
      const note = share ? ` They usually bring about ${share[1]}% of the traffic.` : "";
      m = /^Kliknięć w reklamy tyle co zwykle \((.+?)\), a wizyt o (.+?) mniej/.exec(e);
      if (m) return `As many ad clicks as usual (${m[1]}), but ${m[2]} fewer visits – fewer people came from search, directly or from social media.${note}`;
      m = /^Wizyt ubyło bardziej niż kliknięć w reklamy \((.+?) przy (.+?)\)/.exec(e);
      if (m) return `Visits fell more than ad clicks (${m[1]} vs ${m[2]}) – visits from search, direct and social media fell too.${note}`;
      break;
    }
    case "cr": {
      const fact =
        /zamówieniem kończyło się tylko (.+?) wizyt zamiast zwykłych (.+?) \((.+?)\)/.exec(e) ??
        /zamówień na kliknięcie w reklamę było o (.+?) mniej niż zwykle/.exec(e);
      if (!fact) break;
      const factEn =
        fact.length > 2
          ? `only ${fact[1]} of visits ended in an order instead of the usual ${fact[2]} (${fact[3]})`
          : `there were ${fact[1]} fewer orders per ad click than usual`;
      m = /^(Ruch podobny jak zwykle|Kliknięć w reklamy podobnie jak zwykle) \((.+?)\), ale/.exec(e);
      if (m) {
        const lead = m[1].startsWith("Ruch") ? "Traffic similar to usual" : "About as many ad clicks as usual";
        return `${lead} (${m[2]}), but ${factEn} – that points to the site, the offer or the prices.`;
      }
      return `${factEn.charAt(0).toUpperCase()}${factEn.slice(1)}.`;
    }
    case "aov":
      m = /^Średnie zamówienie to (.+?) zamiast zwykłych ok\. (.+?) \((.+?)\)(?:, choć zamówień tyle co zwykle \((.+?)\))?\.$/.exec(e);
      if (m) return `The average order was ${m[1]} instead of the usual ${m[2]} (${m[3]})${m[4] ? `, although there were as many orders as usual (${m[4]})` : ""}.`;
      break;
    case "tracking": {
      if (c.tracking === "incomplete") {
        m = /^(Dane z reklam|Dane z Analytics|Dane ze sklepu)/.exec(e);
        const src = m ? { "Dane z reklam": "Ad data", "Dane z Analytics": "Analytics data", "Dane ze sklepu": "Shop data" }[m[1]] : "The data";
        return `${src} hasn't refreshed since midnight, so yesterday is probably only partly counted. The numbers should rise after the next download.`;
      }
      if (c.tracking === "visits") {
        m = /^Reklamy dały ([\d\s\u00a0]+) \S+(, tyle co zwykle)?, a Analytics zanotował tylko ([\d\s\u00a0]+) \S+ \((.+?)\)/.exec(e);
        if (m) return `The ads brought ${m[1].trim()} clicks${m[2] ? ", as many as usual" : ""}, but Analytics recorded only ${m[3].trim()} visits (${m[4]}). That's what a broken Google tag or a site that doesn't open looks like.`;
        m = /^Wizyt ubyło bardziej niż kliknięć \((.+?) przy (.+?)\)/.exec(e);
        if (m) return `Visits fell more than clicks (${m[1]} vs ${m[2]}) – it may also be a partial tracking or website outage.`;
        break;
      }
      if (c.tracking === "orders") {
        m = /^Ruch jak zwykle \((.+?)\), a zamówień prawie nie ma \((.+?)\)/.exec(e);
        if (m) return `Traffic as usual (${m[1]}), but there are almost no orders (${m[2]}). That's what a broken cart, payments or purchase tracking looks like.`;
        break;
      }
      const head = outageHead(e);
      if (!head) break;
      const ongoing = /nie odpowiada -|nie widzi |nikt nie kupuje|nie przesyła sprzedaży/.test(head.rest);
      const line: Partial<Record<TrackingKind, string>> = {
        site: ongoing ? "the website isn't responding – anyone who comes sees an error." : "the website didn't respond – anyone who came then saw an error.",
        ga4: ongoing ? "Analytics sees nobody on the site, although the ads are getting clicks." : "Analytics saw nobody on the site, although the ads were getting clicks.",
        checkout: ongoing ? "nobody buys, although people are adding products to the cart." : "nobody bought, although people were adding products to the cart.",
        "shop-feed": ongoing ? "the shop isn't sending its sales to the panel – some orders may still come in." : "the shop wasn't sending its sales to the panel – some orders may still come in.",
      };
      const said = c.tracking ? line[c.tracking] : undefined;
      if (said) return `${head.when} ${said}`;
      break;
    }
  }
  return FALLBACK_EVIDENCE[c.id] ?? FALLBACK_EVIDENCE.tracking;
}

function causeEn(c: DropCause): DropCause {
  const copy = c.id === "tracking" ? TRACKING[c.tracking ?? "visits"] : CAUSE[c.id];
  return { ...c, title: copy.title, short: `${copy.short}${bracket(c.short)}`, evidence: evidenceEn(c), action: copy.action };
}

const CHECKED_LABEL: Record<string, string> = {
  "wydatki na reklamy": "ad spend",
  "koszt wyświetleń": "cost of impressions",
  klikalność: "click-through rate",
  częstotliwość: "frequency",
  "konwersja sklepu": "shop conversion",
  "średnie zamówienie": "average order",
};
const CHECKED_MOVED: Record<string, string> = {
  "wydatki na reklamy wyższe niż zwykle": "ad spend higher than usual",
  "wydatki na reklamy niższe niż zwykle": "ad spend lower than usual",
  "wyświetlenia droższe niż zwykle": "impressions pricier than usual",
  "wyświetlenia tańsze niż zwykle": "impressions cheaper than usual",
  "klikalność wyższa niż zwykle": "click-through rate higher than usual",
  "klikalność niższa niż zwykle": "click-through rate lower than usual",
  "częstotliwość wyższa niż zwykle": "frequency higher than usual",
  "częstotliwość niższa niż zwykle": "frequency lower than usual",
  "konwersja sklepu wyższa niż zwykle": "shop conversion higher than usual",
  "konwersja sklepu niższa niż zwykle": "shop conversion lower than usual",
  "średnie zamówienie wyższe niż zwykle": "average order higher than usual",
  "średnie zamówienie niższe niż zwykle": "average order lower than usual",
};
const PLAIN: Record<string, string> = {
  "ruch spoza reklam w normie": "traffic from outside the ads normal",
  "strona działała": "the website worked",
  "pomiar bez przerw": "tracking without gaps",
  "reklamy - dane za wczoraj jeszcze spływają": "ads – yesterday's data is still coming in",
  "reklamy - za mało danych do porównania": "ads – too little data to compare",
  "częstotliwość - brak danych z Meta": "frequency – no data from Meta",
  "pozostałe przyczyny - sprawdzimy, gdy dane spłyną": "other causes – we'll check once the data is in",
};

/** One "Sprawdziliśmy" item; null when it isn't a known phrase. */
function checkedEn(pl: string): string | null {
  if (PLAIN[pl]) return PLAIN[pl];
  let m = /^(.+) bez zmian$/.exec(pl);
  if (m && CHECKED_LABEL[m[1]]) return `${CHECKED_LABEL[m[1]]} unchanged`;
  m = /^(.+) w normie \((.+)\)$/.exec(pl);
  if (m && CHECKED_LABEL[m[1]]) return `${CHECKED_LABEL[m[1]]} normal (${m[2]})`;
  m = /^(.+) \((.+)\)$/.exec(pl);
  if (m && CHECKED_MOVED[m[1]]) return `${CHECKED_MOVED[m[1]]} (${m[2]})`;
  return null;
}

const UNCLEAR: Record<string, string> = {
  "Nie widać jednej przyczyny - złożyło się kilka mniejszych zmian naraz.":
    "No single cause – several smaller changes added up at once.",
  "Nie widać jednej przyczyny - nic z tego, co sprawdzamy, nie odbiega wyraźnie od normy. Spadek może wynikać z popytu: pogody, świąt albo ruchów konkurencji.":
    "No single cause – nothing we check is clearly off. The drop may come from demand: weather, holidays or competitors' moves.",
  "Nie widać jednej przyczyny - brakuje danych, żeby to rozstrzygnąć.": "No single cause – there isn't enough data to tell.",
};

/** "Dlaczego spadło?" in English: the same finding and causes, the same numbers. */
export function dropEn(d: DropDiagnosis): DropDiagnosis {
  const p = Math.round(Math.abs(d.change) * 100);
  const yesterday = d.window === "yesterday";
  const on = yesterday ? `on ${WEEKDAYS_PLURAL[weekday(d.dates[0])]}` : "on those days";
  const usual = d.key === "sales" ? zl(d.usual) : groupNumber(d.usual);
  return {
    ...d,
    windowLabel: yesterday ? "yesterday" : `the last ${d.dates.length} days`,
    headline: yesterday
      ? `Yesterday ${SUBJECT[d.key](p)} than usual ${on}`
      : `Over the last ${d.dates.length} days ${SUBJECT[d.key](p)} than usual on those weekdays`,
    numbers: `${countOf(d.key, d.actual)}, usually about ${usual} ${on}`,
    likely: d.likely ? causeEn(d.likely) : null,
    also: d.also.map(causeEn),
    unclear: d.unclear === null ? null : UNCLEAR[d.unclear] ?? "No single cause stands out.",
    ruledOut: d.ruledOut.map(checkedEn).filter((s): s is string => s !== null),
    unchecked: d.unchecked.map(checkedEn).filter((s): s is string => s !== null),
    method: "We compare with the same weekday over the previous 4 weeks.",
  };
}

// ---- "Gdzie przepalamy budżet" --------------------------------------------------

const CHANNEL: Record<string, string> = { meta_ads: "Meta", google_ads: "Google", tiktok_ads: "TikTok" };

/** "2,4×" (one decimal, rounded down), "12×" from ten up - as the Polish card. */
function ratioText(r: number): string {
  if (r >= 10) return `${Math.round(r)}×`;
  return `${(Math.floor(r * 10) / 10).toFixed(1).replace(".", ",")}×`;
}

function wasteActionEn(e: WasteEntry): string {
  const a = e.action;
  const sells = e.metric === "cpa" ? "sell" : "bring traffic";
  if (a.startsWith("Wymień w nim reklamy")) return `Replace its ads or switch it off – this campaign's other ad sets ${sells} more cheaply.`;
  if (a.startsWith("Przejrzyj słowa kluczowe")) return `Review this ad group's keywords and ads or pause it – this campaign's other ad groups ${sells} more cheaply.`;
  const buy = /^Ludzie klikają, ale (rzadko|nie) kupują/.exec(a);
  if (buy) return `People click but ${buy[1] === "rzadko" ? "rarely" : "don't"} buy. Check the page the ads lead to, prices and product availability, or lower the budget.`;
  const weak = /^Reklamy słabo przyciągają uwagę \(klikalność (.+?), średnio (.+?)\)\. Wymień kreacje( albo zawęź grupę odbiorców)?/.exec(a);
  if (weak) return `The ads barely catch attention (click-through rate ${weak[1]}, on average ${weak[2]}). Replace the creatives${weak[3] ? " or narrow the audience" : ""} before adding money.`;
  if (a.startsWith("Klikalność jest w porządku")) return "The click-through rate is fine, so the impressions themselves are expensive. Check the audience and bids, or lower this campaign's budget.";
  return "Clicks are expensive here. Check the audience and bids, or lower this campaign's budget.";
}

function wasteEntryEn(e: WasteEntry): WasteEntry {
  const meta = e.channel === "meta_ads";
  const restPlace =
    e.level === "adset" ? `in this campaign's other ${meta ? "ad sets" : "ad groups"}` : `in the other ${CHANNEL[e.channel] ?? e.channel} campaigns`;
  const what = e.metric === "cpa" ? "conversion" : "click";
  const fact =
    e.cost !== null && e.ratio !== null && e.units >= 1
      ? `${e.metric === "cpa" ? "One conversion" : "A click"} costs ${price(e.cost)} here, and ${restPlace} ${price(e.baseline)} on average (${ratioText(e.ratio)} more).`
      : `${zl(e.spend)} was spent here ${e.units > 0 ? `with almost no ${what}s` : `without a single ${what}`}, while at the average cost ${restPlace} (${price(e.baseline)}) it would have bought about ${groupNumber(e.expected)}.`;
  return {
    ...e,
    fact,
    action: wasteActionEn(e),
    move: e.move
      ? {
          ...e.move,
          text: `Move about ${zl(e.move.dailyAmount)} a day from \u201c${e.name}\u201d to \u201c${e.move.toName}\u201d – a ${what} costs ${price(e.move.toCost)} on average there.`,
        }
      : null,
  };
}

/** "Gdzie przepalamy budżet" in English. */
export function wasteEn(r: WasteResult): WasteResult {
  if (r.status !== "found") return r;
  const missing = Math.round(r.missingUnits);
  const unit = r.metric === "cpa" ? plural(missing, "conversion", "conversions") : plural(missing, "click", "clicks");
  return {
    ...r,
    entries: r.entries.map(wasteEntryEn),
    summary:
      `${zl(r.spend)} spent at a clearly ${r.metric === "cpa" ? "pricier conversion" : "pricier click"} than average.` +
      (missing >= 1 ? ` If that money worked like the rest of the budget, it would have brought about ${groupNumber(missing)} more ${unit}.` : ""),
  };
}

// ---- "Co nowego od Twojej ostatniej wizyty" ----------------------------------------

const WEEKDAY_AT_PL = ["w niedzielę", "w poniedziałek", "we wtorek", "w środę", "w czwartek", "w piątek", "w sobotę"];
const MONTHS_GEN_PL = [
  "stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca",
  "lipca", "sierpnia", "września", "października", "listopada", "grudnia",
];

/** "przedwczoraj" / "w czwartek" / "24 grudnia [2025]" -> "the day before yesterday" / "on Thursday" / "on 24 December [2025]". */
export function visitWhenEn(pl: string): string {
  if (pl === "przedwczoraj") return "the day before yesterday";
  const w = WEEKDAY_AT_PL.indexOf(pl);
  if (w >= 0) return `on ${WEEKDAYS[w]}`;
  const m = /^(\d{1,2})\s(\S+)(?: (\d{4}))?$/.exec(pl.replace(/\u00a0/g, " "));
  const month = m ? MONTHS_GEN_PL.indexOf(m[2]) : -1;
  return m && month >= 0 ? `on ${m[1]}${NBSP}${MONTHS[month]}${m[3] ? ` ${m[3]}` : ""}` : "recently";
}

const FACT_LABEL: Record<string, [string, string]> = {
  zamówienie: ["order", "orders"],
  zamówienia: ["order", "orders"],
  zamówień: ["order", "orders"],
  kliknięcie: ["click", "clicks"],
  kliknięcia: ["click", "clicks"],
  kliknięć: ["click", "clicks"],
  wizyta: ["visit", "visits"],
  wizyty: ["visit", "visits"],
  wizyt: ["visit", "visits"],
  sprzedaży: ["in sales", "in sales"],
  "na reklamy": ["on ads", "on ads"],
};

function factEn(f: RecapFact): RecapFact {
  const forms = FACT_LABEL[f.label];
  if (!forms) return f;
  const n = Number(f.value.replace(/[^\d]/g, ""));
  return { ...f, label: n === 1 ? forms[0] : forms[1] };
}

function alertNoteEn(a: RecapAlertNote): RecapAlertNote {
  if (a.text === "bez nowych alertów") return { ...a, text: "no new alerts" };
  const m = /^(\d+) (.+)$/.exec(a.text);
  if (!m) return { ...a, text: a.tone === "bad" ? "new alerts" : "alerts closed" };
  const n = Number(m[1]);
  if (/^now/.test(m[2])) return { ...a, text: `${n} new ${plural(n, "alert", "alerts")}` };
  if (/^alert/.test(m[2])) return { ...a, text: `${n} ${plural(n, "alert", "alerts")} closed` };
  return { ...a, text: `${n} closed` };
}

/** The recap strip in English. Records are Polish headlines: the English strip leaves them out. */
export function recapEn(r: Recap): Recap {
  return { ...r, when: visitWhenEn(r.when), facts: r.facts.map(factEn), alerts: r.alerts.map(alertNoteEn), record: null };
}

// ---- "Audyt mierzenia" ------------------------------------------------------------

const CHECK_TITLE: Record<CheckId, string> = {
  "ga4-tag": "GA4 tag on the site",
  "meta-pixel": "Meta pixel on the site",
  consent: "Cookie consent (Consent Mode)",
  "ga4-sessions": "Visits in GA4",
  "ga4-key-events": "Key events in GA4",
  "ga4-purchases": "Purchases in GA4",
  "meta-purchases": "Purchases in Meta (pixel and Conversions API)",
  "google-conversions": "Conversions in Google Ads",
};

const STATUS_FALLBACK: Record<AuditCheck["status"], string> = {
  ok: "Works.",
  warn: "Needs fixing.",
  bad: "Not working - needs fixing first.",
  unknown: "Worth checking by hand.",
};

const SENTENCES: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  [/^Tag GA4 jest w kodzie strony \((.+)\)\.$/, (m) => `The GA4 tag is in the site's code (${m[1]}).`],
  [/^Piksel Meta jest w kodzie strony \(ID (.+)\)\.$/, (m) => `The Meta pixel is in the site's code (ID ${m[1]}).`],
  [/^Kod piksela Meta jest w kodzie strony\.$/, () => "The Meta pixel code is in the site's code."],
  [/^Piksel uruchamia się dopiero po zgodzie na cookies\.$/, () => "The pixel only starts after cookie consent."],
  [
    /^Tryb zgody Google \(v2\) jest ustawiony w kodzie strony(?:, baner: (.+?))?\.$/,
    (m) => `Google's consent mode (v2) is set in the site's code${m[1] ? `, banner: ${m[1]}` : ""}.`,
  ],
  [
    /^Tryb zgody Google jest, ale w starej wersji - brakuje parametrów ad_user_data i ad_personalization\.$/,
    () => "Google's consent mode is there, but in the old version - the ad_user_data and ad_personalization parameters are missing.",
  ],
  [
    /^Włącz Consent Mode v2 w banerze zgód albo dopisz oba parametry/,
    () =>
      "Turn on Consent Mode v2 in the cookie banner or add both parameters to gtag('consent', 'default', …). In the EU since March 2024, without them Google Ads doesn't build remarketing lists and loses part of the conversions.",
  ],
  [/^Baner zgód: (.+)$/, (m) => `Cookie banner: ${m[1]}`],
  [
    /^GA4 zapisało (.+?) (?:wizytę|wizyty|wizyt) w 14 dni, ostatnie z (.+)\.$/,
    (m) => `GA4 recorded ${m[1]} visits in 14 days, the latest on ${m[2]}.`,
  ],
  [/^Zdarzenia kluczowe spływają: (.+)\.$/, (m) => `Key events are coming in: ${m[1]}.`],
  [/^GA4 nie widzi ok\. (.+?) z (.+?) zamówień \((.+?)\)\.$/, (m) => `GA4 misses about ${m[1]} of ${m[2]} orders (${m[3]}).`],
  [
    /^GA4 widzi (.+?) zamówień ze sklepu - to norma/,
    (m) => `GA4 sees ${m[1]} of the shop's orders - that's normal (some people block tracking).`,
  ],
  [
    /^Część luki to osoby, które odrzucają cookies/,
    () =>
      "Part of the gap is people who reject cookies or block ads. Google consent mode v2 in advanced mode and server-side tagging win back some of these purchases.",
  ],
  [
    /^Tak duża luka to zwykle zdarzenie purchase/,
    () =>
      "A gap this big is usually a purchase event that doesn't fire for some payments (e.g. the return from the payment gateway lands on another page) or tags held back until consent without Google's consent mode. Check the thank-you page for every payment method.",
  ],
  [
    /^Sklep: (.+?) · GA4: (.+?) \((\d+) (?:dzień|dni) z danymi sklepu\)$/,
    (m) => `Shop: ${m[1]} · GA4: ${m[2]} (${m[3]} ${plural(Number(m[3]), "day", "days")} with shop data)`,
  ],
  [
    /^Meta przypisuje reklamom (.+?) z (.+?) zamówień \((.+?)\)\./,
    (m) => `Meta credits its ads with ${m[1]} of ${m[2]} orders (${m[3]}). These are only purchases after Meta ads, so fewer than in the shop is normal.`,
  ],
  [/^Meta zapisała (.+?) (?:zakup|zakupy|zakupów) po reklamach w 14 dni\.$/, (m) => `Meta recorded ${m[1]} purchases after ads in 14 days.`],
  [
    /^Google Ads zapisało (.+?) (zakup|zakupy|zakupów|konwersję|konwersje|konwersji) w 14 dni\.$/,
    (m) => `Google Ads recorded ${m[1]} ${m[2].startsWith("zakup") ? "purchases" : "conversions"} in 14 days.`,
  ],
  [/^Google Ads nie rozdziela tu zakupów od innych konwersji\.$/, () => "Google Ads doesn't separate purchases from other conversions here."],
  [/^(\d+) (?:dzień|dni) z danymi sklepu$/, (m) => `${m[1]} ${plural(Number(m[1]), "day", "days")} with shop data`],
];

/** One audit sentence in English, or null when it isn't a known one. */
function sentenceEn(pl: string | null): string | null {
  if (pl === null) return null;
  for (const [re, en] of SENTENCES) {
    const m = re.exec(pl);
    if (m) return en(m);
  }
  return null;
}

/** "Google Ads: AW-1 · GTM: GTM-2 · stary UA: UA-3" keeps its IDs. */
const detailEn = (pl: string | null) => (pl === null ? null : sentenceEn(pl) ?? pl.replace(/stary UA/g, "old UA").replace(/ i (\d+) więcej/g, " and $1 more"));

function checkEn(c: AuditCheck): AuditCheck {
  return {
    ...c,
    title: CHECK_TITLE[c.id] ?? c.title,
    summary: sentenceEn(c.summary) ?? STATUS_FALLBACK[c.status],
    fix: c.fix === null ? null : sentenceEn(c.fix),
    detail: detailEn(c.detail),
  };
}

function headlineEn(pl: string): string {
  const m = /^(\d+) rzecz/.exec(pl);
  if (m) return `${m[1]} ${plural(Number(m[1]), "thing", "things")} to fix`;
  if (pl === "Mierzenie wygląda dobrze") return "Tracking looks good";
  if (pl.startsWith("Dane spływają, strony")) return "Data comes in, the site couldn't be checked";
  if (pl.startsWith("Dane spływają, brakuje")) return "Data comes in, the site's address is missing";
  return "Tracking audit";
}

function sublineEn(pl: string): string {
  const out: string[] = [];
  const gap = /GA4 nie widzi ok\. (.+?) z (.+?) zamówień \((.+?)\)(?: - to ok\. (.+?) w miesiącu)?\./.exec(pl);
  if (gap) out.push(`GA4 misses about ${gap[1]} of ${gap[2]} orders (${gap[3]})${gap[4] ? ` - about ${gap[4]} a month` : ""}.`);
  const manual = /(\d+) rzecz(?:y)? do sprawdzenia ręcznie\./.exec(pl);
  if (manual) out.push(`${manual[1]} ${plural(Number(manual[1]), "thing", "things")} to check by hand.`);
  if (/W danych nie znaleźliśmy problemów\./.test(pl)) out.push("We found no problems in the data.");
  else if (/Nie znaleźliśmy problemów\./.test(pl)) out.push("We found no problems.");
  if (/Szczegóły i co z tym zrobić/.test(pl)) out.push("Details and what to do - below.");
  return out.join(" ") || "Details below.";
}

/** The tracking audit's result in English (the demo's precomputed one). */
export function auditEn(r: AuditResult): AuditResult {
  return {
    ...r,
    website: {
      ...r.website,
      error: r.website.error === null ? null : "The site couldn't be read, so the tags are judged from the data only.",
      notes: [],
    },
    checks: r.checks.map(checkEn),
    estimateNote: r.estimateNote === null ? null : "Connect the shop's order data and we'll count how many purchases GA4 and Meta miss.",
    headline: headlineEn(r.headline),
    subline: sublineEn(r.subline),
  };
}
