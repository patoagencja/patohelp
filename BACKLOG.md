# Lista pomysłów do panelu

Codziennie w nocy Claude bierze pierwszy punkt z „Do zrobienia”, robi go,
sprawdza testami, przegląda wygląd na zrzutach ekranu i - gdy wszystko
przejdzie - wdraża od razu na produkcję (decyzja właściciela z 31.12.2026).
Rano przychodzi powiadomienie, co weszło. Claude robi
TYLKO to, co jest w „Do zrobienia”. Gdy ta sekcja jest pusta, dopisuje
pomysły do „Pomysłów” i niczego nie wdraża. Plan i uzasadnienie:
`docs/roadmap-asystent.md`.

Żeby coś zrobić: przenieś punkt z „Pomysłów” do „Do zrobienia” (albo dopisz
własny jednym zdaniem). Kolejność w „Do zrobienia” = kolejność robienia.

Zasady dla każdego punktu: bez nowych kosztów AI (żadnych nowych wywołań
modelu), bez nowych bibliotek, klient widzi tylko swoje dane i swoje wydatki.

## Do zrobienia

- Pilne powiadomienia push w zainstalowanej aplikacji (zamówienia spadły do zera, strona nie działa, skok wydatków).

## Pomysły (do wyboru)

- PILNE (do 21.01.2027): Meta wyłącza Graph API v21.0 21 stycznia 2027, a panel woła v21.0 w synchronizacji Meta Ads (`lib/integrations/meta-ads.ts`), w wysyłce WhatsApp (`lib/notify/send.ts`) i w trasie diagnostycznej - przejść na nowszą wersję (najnowsza v27.0) i sprawdzić pola po zmianie. Dotyka synchronizacji, więc zrobi to runda tylko po przeniesieniu do „Do zrobienia”. Źródło: https://developers.facebook.com/docs/graph-api/changelog/versions
- Asystent w telefonie, krok 2: poranne powiadomienie push ok. 8:00 ze skrótem dnia i najpilniejszym alertem (powiadomienia web push w zainstalowanej aplikacji, przełącznik „Powiadomienia”).
- Asystent w telefonie: zainstalowana aplikacja sklepu otwiera się od razu na „Dziś”.
- Asystent w telefonie: wieczorne podsumowanie dnia (push albo Telegram): „dziś 14 200 zł, najlepszy produkt…”.
- (Większe) Allegro: sprzedaż i Allegro Ads w panelu obok Mety i Google, a także gotowe połączenia z IdoSell, Shoperem i WooCommerce zamiast samego API/CSV.
- (Większe) Nowi i powracający klienci ze sklepu: koszt pozyskania nowego klienta, odsetek powrotów i wartość klienta w czasie, według kanału pierwszego zakupu.
- (Wymaga zgody na koszt AI, kilka groszy za pytanie) „Zapytaj o swoje dane”: czat po polsku, który odpowiada na pytania typu „czemu w środę spadło?” na danych klienta, z miesięcznym limitem pytań.
- Konkurencja: podgląd reklam wskazanych konkurentów z Biblioteki reklam Meta - co puszczają i jak długo (długo działające to zwykle ich zwycięzcy).
- Benchmarki: „Twój koszt kliknięcia na tle podobnych sklepów” z anonimowych, zbiorczych danych wszystkich klientów - im więcej klientów, tym trafniejsze.
- Ferie zimowe a geotargetowanie: panel pokaże, w których województwach właśnie zaczynają się ferie (w 2027 trzy tury: od 18.01, 1.02 i 15.02) i podpowie, gdzie przesunąć budżet reklam kierowanych na regiony. Źródło: https://www.portaloswiatowy.pl/komunikaty-men-i-cke/terminy-ferii-zimowych-w-roku-szkolnym-20262027-26395.html
- Telefon kontra komputer: alert, gdy na smartfonach strona konwertuje wyraźnie gorzej niż na komputerach, bo 62% Polaków kupuje w sieci głównie na smartfonie. Źródło: https://tpay.com/user/assets/files_for_download/jak-polacy-lubia-placic-online-2026.pdf
- „Platforma zmieniła Ci ustawienia”: ostrzeżenie, gdy Meta lub Google sama włącza nową funkcję (np. karuzele w Reels od 11.12.2026, Automatic Events w pikselu po 30 dniach), z terminem, do kiedy można się wypisać. Źródło: https://www.jxtgroup.com/this-week-google-meta-ads-dec-21-2026/
- Karta „Efekt marki” dla kampanii wideo: ile osób wyszukało nazwę firmy w Google lub YouTube po obejrzeniu reklam (nowa miara Google Ads „branded searches” dla YouTube i Demand Gen), żeby pokazać wartość kampanii zasięgowych bez bezpośredniej sprzedaży. Źródło: https://support.google.com/google-ads/answer/16212033
- Próg darmowej dostawy: ile zamówień sklepu ma wartość tuż poniżej progu darmowej dostawy, bo według raportu Gemius „E-commerce w Polsce 2026” ponad połowa kupujących rezygnuje przy zbyt wysokim koszcie dostawy. Źródło: https://itwiz.pl/polski-e-commerce-wchodzi-w-nowy-etap-ai-pomaga-kupowac-ale-klient-decyduje/
- „Strażnik Omnibus” dla sklepów: przed promocją (Black Friday, wyprzedaże) panel porówna cenę promocyjną produktu z najniższą ceną z 30 dni przed obniżką i ostrzeże, gdy rabat w reklamie lub sklepie liczony jest od wyższej ceny - za to UOKiK ukarał w styczniu 2026 Zalando i Temu łącznie na prawie 37 mln zł (wymaga codziennego zapisu cen produktów). Źródło: https://uokik.gov.pl/en/is-the-discount-obvious-to-everyone-not-necessarily-lowest-price-in-the-30-days-before-the-discount-penalties-for-zalando-and-temu
- Nieodebrane telefony z reklam (klienci leadowi i salony): karta z liczbą nieodebranych połączeń z reklam Google według godziny i dnia tygodnia, żeby klient wiedział, kiedy obsadzić telefon (Google Ads API podaje status połączenia, godzinę i czas trwania). Źródło: https://developers.google.com/google-ads/api/fields/v25/call_view
- Widoczność w odpowiedziach AI: karta z wizytami z ChatGPT, Gemini i innych asystentów (kanał „AI Assistant” w GA4) oraz wyświetleniami i kliknięciami w AI Overviews i AI Mode (nowy raport GA4 z 10.12.2026, wymaga połączenia z Search Console), z porównaniem miesiąc do miesiąca. Źródło: https://support.google.com/analytics/answer/9164320?hl=en
- Przegląd „Dziś” (1.01.2027): „Na co uważać” nie może przeczyć porannemu skrótowi - gdy dziś spływają zamówienia, alerty „Koszyk lub płatności mogą nie działać” i „Zamówienia ze sklepu przestały spływać” powinny zniknąć albo zmienić się w „wróciło do normy”.
- Przegląd „Dziś”: nagłówek mówi „7 spraw do sprawdzenia”, a lista pokazuje 4 - lepiej „4 najważniejsze z 7”, żeby liczby się zgadzały.
- Przegląd „Dziś”: kafelek celu „Odwiedzili sklep 14 dni” opisuje wizyty, a linijka pod nim mówi o wyświetleniach - nazwa celu i miara muszą mówić o tym samym (i „Odwiedzili sklep 14 dni” brzmi niejasno; np. „Wizyty w sklepie do 7.01”).
- Przegląd „Reklamy” (2.01.2027): mini-wykresy w kafelkach u góry są na telefonie ucięte do kreski, a w kafelku „Klikalność” na komputerze rysują się jako „V” - na telefonie je schować albo dać im pełną szerokość kafelka, a przy mniej niż 3 dniach danych nie rysować wcale.
- Przegląd „Reklamy”: tabela kampanii pokazuje „Działa dobrze” przy kampanii, którą karta „Gdzie przepalamy budżet” niżej wskazuje jako przepalającą budżet - status w tabeli powinien wtedy brzmieć „Do sprawdzenia” i linkować do tej karty.
- Przegląd „Reklamy”: kafelek „Wydatki” (235 334 zł) i podpis tabeli kampanii (235 335 zł) różnią się o złotówkę przez zaokrąglanie - sumować grosze, a zaokrąglać raz na końcu.
- Merchant Center, 31.01.2027: Google odrzuci produkty ze zdjęciami mniejszymi niż 500×500 px - dopisać tę przyczynę do istniejących alertów o produktach z Merchant Center, z kwotą sprzedaży tych produktów z ostatnich 30 dni, i ostrzegać przed terminem. Źródło: https://support.google.com/merchants/answer/16989427

## W toku



## Zrobione

- Szybszy widok 30 dni dla dużych kont: „Ostatnie 30 dni” i widoki miesięczne liczą sumy kampanii w bazie (funkcja z migracji 0043), gdy jest wgrana; bez niej działa jak dotąd. (31.12.2026)
- Reklamy na produkty bez stanu, krok 1: Merchant Center przez konto serwisowe, alert z kosztem reklam na niedostępne lub odrzucone produkty, pole ID Merchant Center w ustawieniach (31.12.2026; wymaga kroków właściciela).
- „Zapytaj nas”: pytanie z kafelka, wykresu, kampanii albo alertu trafia mailem do agencji z linkiem do tego miejsca; lista „Pytania klientów” z „Odpisaliśmy” na /clients i „Twoje pytania” u klienta (31.12.2026; wymaga SQL 0052).
- Akceptacja kreacji, krok 2: „Wyślij poprawioną wersję” (wersje z historią komentarzy), mail do klienta o nowym zestawie i przypomnienie po N dniach, akceptacja całego zestawu naraz, sprzątanie osieroconych plików w Storage. (31.12.2026; wymaga SQL 0053)
- Zysk netto, krok 2: zysk na produktach i (szacunkowo) na kampaniach, porównanie z rokiem temu, linijka w mailu tygodniowym i w „Dziś” (31.12.2026). Do zrobienia później: mieszanka marż z GA4, gdy sklep nie przysyła produktów.
- Kalendarz, krok 3: przypomnienia w „Dziś” i w mailu tygodniowym (T-42/T-28/T-14/T-7/T-2) z checklistą „Zrobione / Pomiń”. (31.12.2026)
- Kalendarz, krok 5: gotowy plan promocji krok po kroku przy wydarzeniu (oferta, kreacje, remarketing, budżet, korekty sezonowe Google Ads, promocje Merchant Center, mail, ostatni dzień dostawy). (31.12.2026)
- Zysk netto, krok 1: marża domyślna lub z CSV per produkt/kategoria, VAT, prowizje i zwroty; karta „Zysk netto” i kolumna w tabeli na stronie Wynik (31.12.2026).
- Kalendarz, krok 4: własne wydarzenia klienta dodawane przez agencję (premiery, wyprzedaże, targi) - nowa tabela, SQL w opisie PR. (31.12.2026; wymaga SQL 0051)
- Kalendarz, krok 2: „Rok temu” na kartach wydarzeń z najbliższych 3 miesięcy - sprzedaż (sklepy) albo ruch na stronie, najlepszy dzień, wydatki i koszt kliknięcia na tle zwykłego dnia przed okazją, z zapisanych danych klienta. Pojawia się, gdy mamy dane z zeszłorocznej edycji. (31.12.2026)
- MER i „co mówią platformy vs sklep” na Przeglądzie sklepu. (31.12.2026)
- Problemy kont reklamowych: odrzucone reklamy, płatności, kampanie ograniczone budżetem (statusy pobierane w synchronizacji). (31.12.2026)
- Asystent w telefonie: „Zrobione” / „Pomiń” przy każdej akcji z „Co dziś robimy” i cotygodniowe podsumowanie „co zrobiliśmy”. (31.12.2026)
- Akceptacja nowych kreacji, krok 1: zakładka „Do akceptacji”, upload przez agencję, decyzja klienta, mail do agencji, licznik w menu (31.12.2026; wymaga SQL 0050).
- Landing kaleidodata.com: odświeżenie strony sprzedażowej pod nowe funkcje (kalendarz z wyprzedzeniem, „Dlaczego spadło?”, przepalony budżet, audyt mierzenia), mocniejsze CTA i sekcja „jak to działa w 3 krokach”. Plus klikalne demo na stronie i przewodnik po panelu (31.12.2026)
- Kalendarz marketingowy, krok 1: zakładka „Kalendarz” (w „Więcej” i w ⌘K) z wydarzeniami PL na 12 miesięcy, fazami (przygotowanie, rozgrzewka, start kampanii, szczyt), odliczaniem, ostatnim dniem dostawy dla sklepów i filtrem branż w adresie strony. Zapisanie branż na stałe przy kliencie - przy kroku 4 (wymaga migracji). (31.12.2026)
- „Dlaczego spadło?”: karta, która przy spadku sama sprawdza zwykłe przyczyny i pisze „najpewniej: …” z dowodem. (31.12.2026)
- Audyt mierzenia: jedno kliknięcie sprawdza piksel Meta, Conversions API, zdarzenia zakupu w GA4 i tryb zgody Google (Consent Mode) i mówi, ile konwersji może uciekać. (31.12.2026)
- „Co nowego od Twojej ostatniej wizyty”: pasek na górze Przeglądu. (31.12.2026)
- „Gdzie przepalamy budżet” na stronie Reklamy, razem z propozycją „przenieś ok. X zł dziennie z A do B”. (31.12.2026)
- Wypalone kreacje: alert, gdy częstotliwość rośnie, a klikalność spada przez 3-5 dni. (31.12.2026)
- Skoki kosztów: alert, gdy CPC lub CPM nagle rośnie o 40%+ przy podobnym ruchu (na tle tego samego dnia tygodnia). (31.12.2026)
- Meta: kompletność historii per konto (klienci z wieloma kontami, DRE).
- Strażnik sklepu: strona nie odpowiada (sprawdzanie z Supabase co 5 min) oraz Analytics / koszyk / piksel Meta przestały spływać.
- „Dziś” — asystent e-commerce w telefonie: poranny skrót, na co uważać, co dziś robimy.
- Mądrzejsze alerty: serie spadków na tle tego samego dnia tygodnia, z podpowiedzią co sprawdzić.
- Miesięczne podsumowanie mailem („Twój październik w skrócie”).
- Pobierz do Excela przy tabelach.
- Prasówka (Newsy) generuje się rano bez przekraczania czasu.
- Testy kreacji prostym językiem (alerty i werdykty przy reklamach).
- Panel jako aplikacja na telefonie (ikona na ekranie głównym, „Zainstaluj aplikację” w menu).
