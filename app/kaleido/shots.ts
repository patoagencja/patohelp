// Screenshots in public/kaleido, taken from the public demo (/demo-full, the
// fictional Mediaspec shop - made-up numbers, no client's data) in light
// mode at 2x. width/height are the files' own pixels; next/image serves
// smaller copies by `sizes`.

export interface Shot {
  src: string;
  width: number;
  height: number;
  alt: string;
}

export const SHOTS = {
  overview: {
    src: "/kaleido/overview.webp",
    width: 2560,
    height: 1952,
    alt: "Przegląd sklepu w Kaleido: 2 585 329 zł sprzedaży z 3 069 zamówień w ostatnich 30 dniach, komentarz AI do tygodnia, alert o koszyku i kafelki sprzedaży, zamówień, zwrotu z reklam i wizyt. Dane przykładowe.",
  },
  dailyNet: {
    src: "/kaleido/daily-net.webp",
    width: 2560,
    height: 1616,
    alt: "Wynik dzień po dniu: przychód 858 710 zł, reklamy razem 110 370 zł, zostaje po reklamach 748 340 zł, a pod spodem tabela dzień po dniu z porównaniem do zeszłego roku. Dane przykładowe.",
  },
  alerts: {
    src: "/kaleido/alerts.webp",
    width: 1920,
    height: 2156,
    alt: "Alerty w Kaleido: pilne - koszyk lub płatności mogą nie działać; ważne - piksel Meta nie liczy zakupów, zamówienia ze sklepu przestały spływać, nie spływają dane z Analytics. Przy każdym: dlaczego to ważne i co sprawdzić. Dane przykładowe.",
  },
  demoPhone: {
    src: "/kaleido/demo-phone.webp",
    width: 780,
    height: 1688,
    alt: "Demo Kaleido na telefonie: przegląd sklepu Mediaspec, 1 893 960 zł sprzedaży z 2 267 zamówień w ostatnich 30 dniach, 5 rzeczy do sprawdzenia i alert o koszyku. Dane przykładowe.",
  },
  todayPhone: {
    src: "/kaleido/today-phone.webp",
    width: 780,
    height: 1688,
    alt: "Widok Dziś na telefonie: „Dzień dobry. Wczoraj 85 588 zł sprzedaży z 99 zamówień - tyle, ile zwykle w czwartki”, a pod spodem sprawy do sprawdzenia. Dane przykładowe.",
  },
} satisfies Record<string, Shot>;
