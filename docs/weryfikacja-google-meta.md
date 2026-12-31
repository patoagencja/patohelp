# Kaleido: jednorazowe ustawienia, po których połączenia się nie rozłączają

Wszystko poniżej robi się **raz dla całego produktu**, nie dla każdego klienta.
Teksty po angielsku są do wklejenia w formularze Google i Meta (ich recenzenci
czytają po angielsku).

## Dziś (ok. 20 minut) - koniec rozłączania u obecnych klientów

### 1. Google: wyjście z trybu „Testing”
W trybie Testing każde połączenie Google (Ads i GA4) wygasa po 7 dniach.

1. Google Cloud Console → projekt z klientem OAuth „pato bot ads” →
   **APIs & Services → OAuth consent screen**.
2. **Publishing status: Testing → Publish app → Confirm.**
3. W panelu Kaleido: Wszyscy klienci → Połączenia → „Połącz ponownie Google”
   (jeden raz, naprawia wszystkich klientów naraz).

Od teraz token Google nie wygasa sam. Dopóki aplikacja nie przejdzie
weryfikacji (niżej), nowe osoby zobaczą przy łączeniu ostrzeżenie
„Google nie zweryfikował tej aplikacji” (Zaawansowane → Przejdź) i obowiązuje
limit 100 kont Google. Dla jednego konta agencji to nie przeszkadza.

### 2. Meta: token System User zamiast prywatnego logowania
Prywatny token wygasa po ok. 60 dniach i pada przy zmianie hasła na Facebooku.
Token System User nie wygasa nigdy.

1. business.facebook.com → **Ustawienia firmy → Użytkownicy → Użytkownicy
   systemowi → Dodaj** (rola: Administrator).
2. **Przypisz zasoby → Konta reklamowe**: zaznacz konta klientów (te
   udostępnione Waszemu Business Managerowi jako partnerowi), uprawnienie
   „Wyświetlanie wyników” wystarczy.
3. **Wygeneruj token**: aplikacja = Wasza aplikacja Meta, uprawnienia
   `ads_read` i `business_management`, **wygaśnięcie: Nigdy**.
4. W Kaleido: Ustawienia klienta → Meta → pole „token System User” → zapisz.
   Panel podmieni token u wszystkich klientów, których konta ten użytkownik
   widzi.

Nowy klient potem tylko dodaje Wasz Business Manager jako partnera do swojego
konta reklamowego, a Wy przypisujecie to konto użytkownikowi systemowemu.

### 3. GA4: konto serwisowe
Klient dodaje adres konta serwisowego jako **Czytelnik** w swoim GA4
(Administracja → Dostęp do usługi → +). Nie wygasa i żaden admin Google
Workspace go nie zablokuje. Wymaga zmiennej `GA4_SERVICE_ACCOUNT_JSON`
(albo wspólnej `GOOGLE_SERVICE_ACCOUNT_JSON`) w Vercel (sprawdź, czy jest ustawiona).

## W tym tygodniu - domena

Weryfikacja Google wymaga, żeby adresy powrotu (redirect URI) były na domenie,
którą potwierdzicie. **Domeny vercel.app nie da się potwierdzić**, więc
najpierw przenieście panel na `app.kaleidodata.com` (lista kroków jest w
rozmowie: Vercel → Domains, rekord w LH.pl, nowe redirect URI w Google i Meta,
`NEXT_PUBLIC_APP_URL`, redeploy).

Potem **Google Search Console → Dodaj usługę → Domena → kaleidodata.com** i
wpisz rekord TXT, który pokaże, w strefie DNS w LH.pl.

## Potem - wnioski (pełny samoobsługowy produkt)

Bez tego każdy nowy klient łączący się sam zobaczy ostrzeżenia, a Meta pozwoli
podłączać tylko osoby dodane do aplikacji. Weryfikacje trwają od kilku dni do
kilku tygodni, więc warto je złożyć jak najwcześniej.

### Google: weryfikacja aplikacji

**OAuth consent screen → Branding:**
- App name: `Kaleido`
- User support email: adres firmowy
- App logo: `public/icons/icon-512.png` z repozytorium (min. 120×120)
- Application home page: `https://kaleidodata.com`
- Privacy policy: `https://kaleidodata.com/privacy`
- Terms of service: `https://kaleidodata.com/terms`
- Authorized domains: `kaleidodata.com`

**Data access → zakresy i uzasadnienia** (wklej po angielsku):

`https://www.googleapis.com/auth/adwords`
> Kaleido is a read-only reporting dashboard for businesses. We use the Google
> Ads API only to read campaign performance metrics (cost, impressions, clicks,
> conversions) for the ad accounts the user selects, and show them in that
> business's own dashboard next to its other marketing channels. The Google Ads
> API has no read-only scope, so we request this one, but the app only sends
> reporting (search) requests: it never creates, changes or deletes campaigns.
> The data is not sold, not used for advertising and not used to train AI models.

`https://www.googleapis.com/auth/analytics.readonly`
> We read aggregated Google Analytics 4 reports (sessions, traffic sources,
> devices, top pages, e-commerce revenue) from the properties the user selects,
> to show them in the business's own dashboard and compare traffic and sales
> with ad spend. Read-only; the data is not shared, sold or used for training
> AI models.

**Film demonstracyjny** (YouTube, niepubliczny, ok. 2-3 min, po angielsku:
napisy albo lektor):
1. Strona `kaleidodata.com` z nazwą aplikacji i linkiem do polityki prywatności.
2. Logowanie do panelu na `app.kaleidodata.com`.
3. „Połącz Google Ads” → ekran zgody Google: widać nazwę „Kaleido”, zakresy i
   pasek adresu z identyfikatorem klienta OAuth (przeglądarka w języku
   angielskim).
4. Wybór kont → dane Google Ads na stronie Reklamy i dane GA4 na stronie
   Strona www.
5. Gdzie użytkownik może rozłączyć integrację.

Developer token Google Ads API: poziom **Basic** wystarcza na start (limit
15 000 operacji dziennie). Przy kilkudziesięciu klientach złóżcie wniosek o
**Standard**.

### Meta: weryfikacja firmy i App Review

1. **Weryfikacja firmy**: business.facebook.com → Ustawienia firmy → Centrum
   bezpieczeństwa → Weryfikacja firmy. Dokument rejestrowy (KRS/CEIDG) z tą
   samą nazwą i adresem co w Business Managerze, potwierdzenie domeny
   `kaleidodata.com` (meta-tag albo rekord TXT w LH.pl).
2. **Ustawienia aplikacji** (developers.facebook.com → Twoja aplikacja →
   Ustawienia → Podstawowe):
   - Privacy Policy URL: `https://kaleidodata.com/privacy`
   - Terms of Service URL: `https://kaleidodata.com/terms`
   - User data deletion → Data deletion instructions URL:
     `https://kaleidodata.com/privacy#usuniecie-danych`
   - App icon 1024×1024, kategoria: Business
   - App Domains: `kaleidodata.com`
3. **App Review → Advanced Access** dla `ads_read` i `business_management`
   (wklej po angielsku):

`ads_read`
> Kaleido shows businesses their own Meta Ads results (spend, reach,
> impressions, clicks, CTR and conversions per campaign, ad set and ad) in a
> read-only reporting dashboard, next to Google Ads and Google Analytics. A
> business connects its ad accounts and chooses which accounts to include. We
> only read insights; we never create or edit ads. The data is shown only to
> that business and its agency.

`business_management`
> Used to list the ad accounts a business owns or has shared with our Business
> Manager as a partner, so the user can choose which accounts to include in
> their dashboard. We do not change any Business Manager settings.

   Screencast: logowanie testowym użytkownikiem → połączenie Meta → wybór kont
   → gdzie dane pojawiają się w panelu.
4. **Facebook Login for Business → Konfiguracje → Utwórz**: typ tokenu
   **System-user access token**, uprawnienia `ads_read`,
   `business_management`, zasoby: konta reklamowe. Skopiuj **ID
   konfiguracji** i wklej w Vercel jako `META_LOGIN_CONFIG_ID`, potem
   redeploy. Od tej chwili klient łączący Metę sam dostaje token, który nie
   wygasa.
