# Lista pomysłów do panelu

Co poniedziałek rano Claude bierze pierwszy punkt z „Do zrobienia”, robi go,
sprawdza testami i wystawia PR do akceptacji. Na produkcję wchodzi dopiero po
kliknięciu „Merge”. Claude robi TYLKO to, co jest w „Do zrobienia” — gdy ta
sekcja jest pusta, nic nie zmienia.

Żeby coś zrobić: przenieś punkt z „Pomysłów” do „Do zrobienia” (albo dopisz
własny jednym zdaniem). Kolejność w „Do zrobienia” = kolejność robienia.

Zasady dla każdego punktu: bez nowych kosztów AI (żadnych nowych wywołań
modelu), bez nowych bibliotek, klient widzi tylko swoje dane i swoje wydatki.

## Do zrobienia


## Pomysły (do wyboru)

- Asystent w telefonie, krok 2: poranne powiadomienie push ok. 8:00 ze skrótem dnia i najpilniejszym alertem (powiadomienia web push w zainstalowanej aplikacji, przełącznik „Powiadomienia”).
- Asystent w telefonie: natychmiastowy push przy pilnych alertach (skok wydatków, zamówienia spadły do zera, strona nie odpowiada).
- Asystent w telefonie: zainstalowana aplikacja sklepu otwiera się od razu na „Dziś”.
- Asystent w telefonie: „Zrobione” / „Pomiń” przy każdej akcji z „Co dziś robimy” i cotygodniowe podsumowanie „co zrobiliśmy”.
- Asystent w telefonie: wieczorne podsumowanie dnia (push albo Telegram): „dziś 14 200 zł, najlepszy produkt…”.
- „Co nowego od Twojej ostatniej wizyty”: kiedy klient wraca do panelu po kilku dniach, na górze Przeglądu krótki pasek: ile wydano i ile było kliknięć/wizyt od jego ostatniej wizyty, nowe rekordy, nowe i zamknięte alerty. Zapamiętywać datę ostatniej wizyty per użytkownik. Znika po kliknięciu „OK”.
- „Zapytaj nas” przy każdym kafelku, wykresie i kampanii: klient wpisuje pytanie („czemu w środę spadło?”), a ono trafia mailem do opiekuna z agencji, z linkiem do tego miejsca w panelu i wybranym zakresem dat. W panelu agencji lista pytań z odpowiedzią „odpisaliśmy”.
- „Gdzie przepalamy budżet”: na stronie Reklamy krótka lista kampanii i zestawów reklam, które w wybranym okresie wydały sporo, a dały wyraźnie gorszy wynik niż średnia klienta (drogie kliknięcie, niska klikalność), z prostym zdaniem „co z tym robimy”. Liczone z danych, które już są, bez AI. Dla klientów wizerunkowych tylko kliknięcia i ruch, bez sprzedaży.
- (Większe, na kilka tygodni) Akceptacja nowych kreacji w panelu: agencja wrzuca projekty reklam, klient ogląda je w zakładce „Do akceptacji” i klika „Akceptuję” albo dopisuje uwagi. Pliki w Supabase Storage, powiadomienie mailem do agencji. Zrobić w kilku małych PR-ach.
- Szybszy widok 30 dni dla dużych kont (OLX): użyć funkcji z migracji 0043 także dla zakresu 30 dni (`LONG_RANGE_DAYS`), jeśli 0043 jest już wgrana.
- „Ile naprawdę zarabiasz”: na Przeglądzie sklepu jedna liczba MER (sprzedaż sklepu / wszystkie reklamy) i zestawienie „co mówią platformy vs sklep” - np. Meta i Google razem przypisują sobie 140% zamówień, które sklep naprawdę miał. Z danych, które już są.
- Przesunięcia budżetu: do „Gdzie przepalamy budżet” dopisać konkretną propozycję „przenieś ok. X zł dziennie z kampanii A do B”, wyliczoną z wyników obu kampanii (bez AI).
- „Dlaczego spadło?”: przy spadku sprzedaży lub ruchu jedna karta, która sama sprawdza zwykłe przyczyny (strona, koszyk, piksel, wstrzymane kampanie, budżet, droższe wyświetlenia, gorsza klikalność, rosnąca częstotliwość) i pisze „najpewniej: …” z dowodem.
- Wypalone kreacje: alert, gdy reklama Meta się „wypala” (częstotliwość rośnie, a klikalność spada przez kilka dni), z podpowiedzią „czas na nową kreację”.
- Problemy kont reklamowych: alert po polsku o odrzuconych reklamach, zablokowanym koncie albo nieudanej płatności i o kampaniach ograniczonych budżetem („tracisz ok. X kliknięć dziennie”).
- (Większe) Zysk netto: koszty produktów (marża na produkt lub kategorię, import z CSV), zwroty i prowizje płatności - ile naprawdę zostaje dziennie, na kampanię i na produkt.
- (Większe) Allegro: sprzedaż i Allegro Ads w panelu obok Mety i Google, a także gotowe połączenia z IdoSell, Shoperem i WooCommerce zamiast samego API/CSV.
- (Większe) Reklamy na produkty bez stanu: alert, gdy reklamy prowadzą do produktu, którego nie ma na stanie albo który Google Merchant Center odrzucił.
- (Większe) Nowi i powracający klienci ze sklepu: koszt pozyskania nowego klienta, odsetek powrotów i wartość klienta w czasie, według kanału pierwszego zakupu.
- (Wymaga zgody na koszt AI, kilka groszy za pytanie) „Zapytaj o swoje dane”: czat po polsku, który odpowiada na pytania typu „czemu w środę spadło?” na danych klienta, z miesięcznym limitem pytań.
- Konkurencja: podgląd reklam wskazanych konkurentów z Biblioteki reklam Meta - co puszczają i jak długo (długo działające to zwykle ich zwycięzcy).
- Audyt mierzenia: jedno kliknięcie sprawdza piksel Meta, Conversions API, zdarzenia zakupu w GA4 i tryb zgody Google (Consent Mode) i mówi, ile konwersji może uciekać.
- Benchmarki: „Twój koszt kliknięcia na tle podobnych sklepów” z anonimowych, zbiorczych danych wszystkich klientów - im więcej klientów, tym trafniejsze.

## W toku (PR)


## Zrobione

- Meta: kompletność historii per konto (klienci z wieloma kontami, DRE).
- Strażnik sklepu: strona nie odpowiada (sprawdzanie z Supabase co 5 min) oraz Analytics / koszyk / piksel Meta przestały spływać.
- „Dziś” — asystent e-commerce w telefonie: poranny skrót, na co uważać, co dziś robimy.
- Mądrzejsze alerty: serie spadków na tle tego samego dnia tygodnia, z podpowiedzią co sprawdzić.
- Miesięczne podsumowanie mailem („Twój październik w skrócie”).
- Pobierz do Excela przy tabelach.
- Prasówka (Newsy) generuje się rano bez przekraczania czasu.
- Testy kreacji prostym językiem (alerty i werdykty przy reklamach).
- Panel jako aplikacja na telefonie (ikona na ekranie głównym, „Zainstaluj aplikację” w menu).
