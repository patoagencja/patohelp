# Kaleido jako asystent: audyt i plan

Cel: panel ma działać jak dobry opiekun kampanii i sklepu. Sam ostrzega, zanim
coś się posypie, przypomina o ważnych okresach z wyprzedzeniem i mówi, co
zrobić dziś. Nie ma być kolejnym zestawem wykresów.

Ten plik czyta codzienna automatyczna praca nad panelem (zadanie „Kaleido
codziennie”). Kolejność realizacji jest w `BACKLOG.md` → „Do zrobienia”.

Zasady dla każdego punktu (bez zmian):
- bez nowych kosztów AI, chyba że punkt ma dopisek „[zgoda na AI]” i właściciel ją dał;
- bez nowych bibliotek;
- nigdy nie wywoływać API reklamowych przy otwieraniu strony;
- klient widzi tylko swoje dane i wydatki;
- klienci wizerunkowi (np. drzwi) nie widzą ROAS ani przychodu.

---

## 1. Co panel już umie

Stan na koniec 2026. Tych rzeczy nie robimy drugi raz, tylko je rozwijamy.

- **Alerty i anomalie:** serie spadków na tle tego samego dnia tygodnia, tempo
  wydawania budżetu, testy kreacji z werdyktami, alerty e-commerce.
- **Strażnik sklepu:** pilnuje, czy strona działa i czy spływają dane z GA4, z koszyka i z piksela Meta.
- **„Dziś”:** poranny skrót, „na co uważać”, „co dziś robimy” (wersja na telefon).
- **Sezon:** okno sezonu sklepu sezonowego, budżet na sezon, prognoza, rynki i produkty.
- **Wynik dzień po dniu:** przychód, koszty i wynik netto.
- **Raporty:** miesięczny raport, podsumowania mailem, eksport do Excela, prezentacja.
- **Kreacje, Reklamy, Sprzedaż, Witryna (GA4), Newsy (prasówka), Słowniczek.**
- **Komentarz AI raz w tygodniu.** Od 2026-12 stoi przez brak środków na koncie Anthropic.
- **Panel w marce klienta:** kolory, logo, znak w tle, ikona aplikacji.
- **Połączenia bez logowania:** Google Ads przez konto serwisowe w MCC, GA4 przez
  delegację (adres w domenie kaleidodata.com), Meta przez token System User.

## 2. Czego brakuje, żeby to był asystent

Ułożone według wartości dla klienta. Oznaczenia: **[sklep]** dotyczy klientów
e-commerce, **[lead]** wizerunkowych i leadowych, **[oba]** wszystkich.
Wielkość: S to dzień pracy, M to 2–4 dni, L to więcej.

### A. Kalendarz marketingowy z wyprzedzeniem (najważniejsze)

Klient i opiekun widzą, co nadchodzi, **kiedy zacząć** i **co zrobić teraz**.

1. **Kalendarz wydarzeń PL [oba, M].** Lista świąt i okazji handlowych na
   najbliższe 12 miesięcy. Przy każdej pozycji:
   - fazy z datami: przygotowanie → rozgrzewka → start sprzedaży → szczyt →
     ostatni dzień dostawy → po wydarzeniu;
   - odliczanie do najbliższej fazy;
   - branże, dla których wydarzenie ma sens. Klient wybiera swoje branże, a pozostałe wydarzenia są ukryte.
2. **„Rok temu w tym okresie” [oba, M].** Przy każdym wydarzeniu dane klienta z
   tego samego okna rok wcześniej. Na przykład: „Walentynki 2026: +38% sprzedaży
   vs zwykły tydzień, najlepszy dzień 10.02, CPC +22%”. Dane mamy (365–470 dni
   historii). Bez AI.
3. **Przypomnienia w „Dziś” i w mailu tygodniowym [oba, S].** W T-42, T-28, T-14,
   T-7 i T-2 dni krótko: „za 4 tygodnie Dzień Matki: zamów kreacje, zaplanuj
   ofertę”. Przy każdej akcji przyciski „Zrobione” i „Pomiń”.
4. **Własne wydarzenia klienta [oba, M, migracja].** Agencja dopisuje premiery,
   wyprzedaże, targi i dni otwarte. Działają tak samo jak wydarzenia z kalendarza.
5. **Plan promocji krok po kroku [oba, S].** Gotowa checklista na wydarzenie:
   oferta, kreacje, grupy remarketingowe, budżet, korekty sezonowe w Google Ads,
   promocje w Merchant Center, mail, ostatni dzień dostawy na stronie.
6. **[zgoda na AI] Pomysły na promocję.** Model podpowiada 3 pomysły na
   wydarzenie, z danych klienta i branży. To kilka groszy za wydarzenie.

### B. Ostrzeganie przed problemami (anomalie 2.0)

7. **„Dlaczego spadło?” [oba, M].** Przy spadku sprzedaży lub ruchu jedna karta,
   która sama sprawdza zwykłe przyczyny: strona, koszyk, piksel, wstrzymane
   kampanie, wyczerpany budżet, droższe wyświetlenia, gorsza klikalność, rosnąca
   częstotliwość. Pisze „najpewniej: …” i pokazuje dowód. Bez AI.
8. **Wypalone kreacje [oba, S].** Częstotliwość rośnie, a klikalność spada przez
   3–5 dni: „czas na nową kreację w zestawie X”.
9. **Problemy kont reklamowych [oba, M].** Odrzucone reklamy, zablokowane konto,
   nieudana płatność, kampanie ograniczone budżetem („tracisz ok. X kliknięć
   dziennie”). Wymaga pobierania statusów w synchronizacji, nie przy otwieraniu strony.
10. **Skoki kosztów [oba, S].** CPC lub CPM nagle +40% przy podobnym ruchu,
    porównane z tym samym dniem tygodnia.
11. **Pilne powiadomienia push [oba, M].** Zamówienia spadły do zera, strona nie
    działa, wydatki skoczyły. Powiadomienie web push w zainstalowanej aplikacji.
12. **Produkty bez stanu w reklamach [sklep, L].** Reklamy prowadzą do produktu,
    którego nie ma albo który Merchant Center odrzucił.

### C. Pieniądze: gdzie tracimy i gdzie dołożyć

13. **„Gdzie przepalamy budżet” [oba, S].** Kampanie i zestawy, które wydały dużo
    przy wyraźnie gorszym wyniku niż średnia klienta, ze zdaniem „co z tym robimy”.
14. **Przesunięcia budżetu [oba, S].** „Przenieś ok. X zł dziennie z A do B”,
    wyliczone z wyników obu kampanii.
15. **MER i „co mówią platformy vs sklep” [sklep, S].** Sprzedaż sklepu podzielona
    przez wszystkie reklamy. Meta i Google razem przypisują sobie np. 140% zamówień.
16. **Zysk netto na kampanię i produkt [sklep, L].** Marże z pliku CSV, zwroty, prowizje.

### D. Wygoda i nawyk

17. **„Co nowego od ostatniej wizyty” [oba, S].**
18. **„Zapytaj nas” przy kafelkach [oba, M].** Pytanie trafia mailem do opiekuna.
19. **Poranny i wieczorny skrót push [oba, M].**
20. **[zgoda na AI] Czat „Zapytaj o swoje dane”** z miesięcznym limitem.

### E. Dla klientów leadowych i z siecią salonów [lead]

21. **Sezon remontowy i budowlany.** Fazy wiosna (III–VI) i jesień (IX–XI) w
    kalendarzu dla branży „dom i budownictwo”, z „rok temu” na ruchu i kliknięciach.
22. **Leady jako zdarzenia kluczowe z GA4.** Liczba i koszt na dzień i kampanię.
    Tylko za zgodą właściciela, bo dla klienta wizerunkowego to nowa metryka.
23. **Wizytówki Google salonów [L].** Wyświetlenia, telefony, trasy. Wymaga
    dostępu do Business Profile API: osobny wniosek w Google i konto serwisowe lub delegacja.

---

## 3. Kalendarz: specyfikacja dla kroku 1

### Dane

Moduł `lib/calendar/` bez importów z „@/”, żeby dało się go testować.
- Wydarzenia stałe mają datę MM-DD.
- Ruchome są liczone: Wielkanoc (algorytm Gaussa), Tłusty czwartek
  (Wielkanoc − 52 dni), Boże Ciało (+60), Black Friday (dzień po 4. czwartku
  listopada), Cyber Monday (+3).
- Daty, które ogłasza ktoś trzeci (Prime Day, targi, Dzień Darmowej Dostawy),
  oznaczamy jako „do potwierdzenia” i pokazujemy jako przybliżone.

Typ wydarzenia:
- `id`, `name`, `date` (albo funkcja roku), `size` (`duze` | `srednie` | `male`);
- `branches`: `wszystkie`, `prezenty`, `moda`, `uroda-zdrowie`, `dom-budownictwo`, `dzieci`, `elektronika`, `jedzenie`;
- `deliveryCutoffDays`: ile dni przed wydarzeniem kończy się dostawa przed świętem;
- `note`: jedno zdanie po polsku.

### Fazy i wyprzedzenie

To praktyka branżowa, nie twarde reguły. Panel pokazuje je jako sugestię.

| Wielkość | Przygotowanie (oferta, kreacje) | Rozgrzewka (zasięg, wideo, remarketing) | Start sprzedaży | Szczyt |
|---|---|---|---|---|
| duże (Black Friday, Święta) | T-42 | T-21 | T-10 | T-3…T0 |
| średnie (Walentynki, Dzień Matki, Wielkanoc, Dzień Dziecka) | T-28 | T-14 | T-10 | T-5…T0 |
| małe (Dzień Babci, Dzień Kobiet, Halloween, Tłusty czwartek) | T-21 | T-10 | T-7 | T-3…T0 |

Dlaczego tak:
- **Meta:** nowy zestaw reklam potrzebuje ok. tygodnia i ok. 50 zdarzeń, żeby wyjść
  z fazy uczenia, więc start sprzedaży to co najmniej 7–10 dni przed szczytem.
  W szczycie nie robimy dużych zmian. Budżet podnosimy stopniowo, o 20–30% naraz.
- **Google Ads:** przy promocjach 1–7 dniowych używamy korekt sezonowych
  (seasonality adjustments) w strategii inteligentnego ustalania stawek.
  Promocje w Merchant Center zgłaszamy kilka dni wcześniej, bo Google je sprawdza.
- **Dostawa:** ostatni dzień zamówień z dostawą przed świętem wpisujemy na stronie i w reklamach, a po nim zmieniamy komunikat.

### Wydarzenia PL na 2027

Daty policzone:
- 21.01 Dzień Babci, 22.01 Dzień Dziadka (prezenty; małe).
- Styczeń: wyprzedaże posezonowe (moda, elektronika).
- 4.02 Tłusty czwartek (jedzenie; małe).
- 14.02 Walentynki (prezenty, uroda-zdrowie, moda; średnie; dostawa do ok. 11.02).
- 8.03 Dzień Kobiet (prezenty, uroda-zdrowie; małe).
- 28.03 Wielkanoc (wszystkie; średnie; dostawa do ok. 24.03).
- 1–3.05 Majówka, długi weekend (dom-budownictwo, ogród, wyjazdy).
- 26.05 Dzień Matki (prezenty, uroda-zdrowie; średnie).
- 27.05 Boże Ciało, długi weekend.
- 1.06 Dzień Dziecka (dzieci, prezenty; średnie).
- 23.06 Dzień Ojca (prezenty, elektronika; małe).
- 25.06 koniec roku szkolnego, start wakacji.
- Sierpień: Back to school (dzieci, elektronika, moda; średnie; szczyt 15–31.08).
- 30.09 Dzień Chłopaka (prezenty; małe).
- 31.10 Halloween (małe).
- 11.11 Dzień Singla i Święto Niepodległości (elektronika, moda; średnie).
- 26.11 Black Friday, 29.11 Cyber Monday (wszystkie; duże; Black Week 22–29.11).
- 6.12 Mikołajki (prezenty, dzieci; średnie).
- Ok. 18–20.12 ostatni dzień dostaw przed Świętami (zależy od kuriera).
- 24–26.12 Święta (wszystkie; duże).
- Od 27.12 wyprzedaże poświąteczne.

Do potwierdzenia: Prime Day (zwykle lipiec), Dzień Darmowej Dostawy (zwykle
początek grudnia), ferie zimowe (różne terminy w województwach), targi
branżowe klienta (np. budowlane na przełomie stycznia i lutego). Te dopisuje
agencja jako własne wydarzenia klienta (punkt 4).

---

## 4. Kto co robi każdego dnia (role)

Codzienna praca działa jak mały zespół. Role pracują równolegle tam, gdzie się da.

- **Badacz.**
  - Sprawdza najbliższe 60 dni kalendarza dla każdego klienta.
  - Potwierdza daty oznaczone „do potwierdzenia”, zawsze ze źródłem.
  - Śledzi zmiany w Meta Ads, Google Ads i GA4, które dotykają klientów.
  - Szuka, co mogłoby pomóc sklepom i firmom leadowym.
  - Wyniki dopisuje do „Pomysłów” w `BACKLOG.md`, jednym zdaniem i z linkiem do źródła. Nie wdraża sam.
- **Programista.**
  - Bierze pierwszy punkt z „Do zrobienia” i robi go w jednym PR-ze z testami.
  - Przed PR-em muszą przejść tsc, testy i build.
- **Projektant.**
  - Przegląda zmienione ekrany na zrzutach (jasny i ciemny motyw, 1440 px i telefon) i poprawia w tym samym PR-ze to, co odstaje.
  - Raz w tygodniu (poniedziałek) robi przegląd jednego istniejącego ekranu, na zmianę: Przegląd, Dziś, Reklamy, Sprzedaż, Witryna, Kalendarz. Wnioski dopisuje do „Pomysłów”.
  - Dla wyglądu: Linear, Stripe, Vercel; ma być spokojnie, czytelnie, bez przeładowania.

## 5. Kolejność realizacji

Kolejność, w jakiej bierze je codzienna praca, jest w `BACKLOG.md` → „Do zrobienia”.
Jeden punkt to jeden PR. Większy punkt dzielimy na kilka PR-ów, każdy działający samodzielnie.
