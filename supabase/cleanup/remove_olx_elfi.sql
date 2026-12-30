-- =============================================================================
-- USUNIĘCIE KLIENTÓW OLX I ELFI - jednorazowo, uruchamiasz ręcznie.
--
-- To NIE jest migracja. Supabase -> SQL Editor, w dwóch krokach:
--
--   1. CZĘŚĆ 1 - PODGLĄD. Same SELECT-y, niczego nie zmieniają. Zaznacz
--      jedno zapytanie (1a, 1b, 1c, 1d) i kliknij Run - edytor pokazuje
--      wynik tylko ostatniego zapytania. Sprawdź, czy to na pewno ci dwaj
--      klienci i ile danych zniknie.
--   2. CZĘŚĆ 2 - USUNIĘCIE. Zaznacz całą część 2 (od "begin;" do końca
--      pliku) i kliknij Run. Wszystko dzieje się w jednej transakcji:
--      przejdzie całość albo nic.
--
-- !!! TEGO NIE DA SIĘ COFNĄĆ. Dane reklam i Analytics, cele, alerty, raporty,
-- integracje (razem z zaszyfrowanymi tokenami), sprzedaż sklepu, koszty
-- ręczne i konta logowania tych klientów znikają na zawsze. Jeśli chcesz
-- mieć kopię, zrób backup bazy przed częścią 2 (Database -> Backups).
--
-- Klientów wybieramy wyłącznie po adresie panelu (slug): 'olx', 'elfi' i
-- 'https-www-olx-pl' - stary adres OLX z wklejonego linku, na wypadek gdyby
-- nigdy nie został zmieniony na 'olx'. DRE, Sunew, kolejni klienci i konta
-- agencji nie są ruszani.
--
-- Skrypt jest idempotentny: uruchomiony ponownie po udanym usunięciu nic nie
-- zmienia i nie zgłasza błędu (nie ma już czego usuwać).
--
-- Demo: jeśli publiczne demo (/demo-full) pokazywało liczby jednego z tych
-- klientów (zrzut z karty "Demo" w Ustawieniach = wiersz 'demo-profile' w
-- report_cache, zapytanie 1d), zrzut zniknie razem z klientem i demo wróci
-- do przykładowych danych - najpóźniej po 10 minutach, tyle aplikacja
-- trzyma go w pamięci podręcznej. Nowy zrzut zrobisz w Ustawieniach innego
-- sklepu.
--
-- -----------------------------------------------------------------------------
-- Co należy do klienta (sprawdzone na wszystkich plikach supabase/migrations;
-- numer migracji w nawiasie):
--
-- ON DELETE CASCADE - znika samo razem z wierszem w clients (33 tabele):
--   integrations, ads_daily, ga4_daily, ai_summaries, sync_runs (0001),
--   oauth_states (0004), client_budgets, client_events, client_alerts (0005),
--   creatives (0007), demographics (0008), campaign_flights (0009),
--   notification_settings, notifications_sent (0010), report_cache (0013),
--   share_links (0014), ecom_analyses (0016), ga4_items_daily (0018),
--   client_invitations (0020), ecom_settings, revenue_goals (0021),
--   google_search_terms (0023), ga4_activity_heatmap (0024),
--   google_impression_share (0027), ga4_new_vs_returning (0028),
--   engagement_goals (0030), ads_adset_daily (0033), shop_sales_daily,
--   shop_ingest_keys (0038), ads_ad_daily (0039), site_checks,
--   site_status (0045), manual_ad_costs (0046).
--
-- ON DELETE SET NULL - samo się NIE usuwa:
--   users.client_id (0001). Samo usunięcie klienta zostawiłoby jego konta
--   logowania, tylko bez przypisania. Dlatego część 2 najpierw usuwa konta
--   z rolą 'client' przypisane do tych klientów:
--   zaproszone osoby i linki z hasłem (adresy @link.patoagencja.com).
--   Usunięcie w auth.users kasuje też ich sesje i wiersz w users
--   (users.id -> auth.users ON DELETE CASCADE). Konta agencji (admin,
--   member) zostają; gdyby któreś miało wpisanego jednego z tych klientów,
--   baza wyczyści tylko to pole.
--
-- Klucze do kont, które usuwamy (bez wpływu na innych klientów):
--   oauth_states.user_id -> auth.users: CASCADE (0004),
--   share_links.created_by -> auth.users: SET NULL (0026),
--   client_events.created_by -> users: SET NULL (0005),
--   manual_ad_costs.updated_by -> users: SET NULL (0046).
--
-- Kolumna client_id bez klucza obcego do clients: w migracjach nie ma takiej
-- tabeli. Część 2 i tak przegląda bazę i czyści każdą taką tabelę (oraz
-- każdy klucz do clients bez kaskady), gdyby ktoś dodał ją ręcznie.
--
-- Nie należą do żadnego klienta: news_items, news_runs, site_guard_runs,
-- landing_leads.
-- =============================================================================


-- =============================================================================
-- CZĘŚĆ 1 - PODGLĄD (same SELECT-y, niczego nie zmieniają)
-- =============================================================================

-- 1a. Klienci do usunięcia. Zwykle dwa wiersze: OLX i Elfi.
select id, slug, name, created_at
from public.clients
where slug in ('olx', 'https-www-olx-pl', 'elfi')
order by slug;

-- 1b. Ile wierszy tych klientów jest w każdej tabeli i co się z nimi stanie.
--     Lista tabel pochodzi z bazy (klucze obce do clients i kolumny
--     client_id), więc widać też tabele dodane poza migracjami.
with cele as (
  select coalesce(array_agg(id), '{}'::uuid[]) as ids
  from public.clients
  where slug in ('olx', 'https-www-olx-pl', 'elfi')
),
kolumny as (
  select ns.nspname as schemat, cl.relname as tabela, att.attname as kolumna,
         att.atttypid = 'uuid'::regtype as jest_uuid,
         case
           when con.confdeltype = 'c' then 'CASCADE: znika razem z klientem'
           when cl.oid = 'public.users'::regclass
             then 'SET NULL: konta klienta usuwa część 2, konta agencji zostają'
           else 'klucz bez kaskady: usuwa część 2'
         end as co_sie_stanie
  from pg_constraint con
  join pg_class cl on cl.oid = con.conrelid
  join pg_namespace ns on ns.oid = cl.relnamespace
  join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
  where con.contype = 'f'
    and con.confrelid = 'public.clients'::regclass
    and con.conparentid = 0
  union all
  select ns.nspname, cl.relname, att.attname,
         att.atttypid = 'uuid'::regtype,
         'BRAK klucza do clients: usuwa część 2'
  from pg_class cl
  join pg_namespace ns on ns.oid = cl.relnamespace
  join pg_attribute att on att.attrelid = cl.oid
  where ns.nspname = 'public'
    and cl.relkind in ('r', 'p')
    and not cl.relispartition
    and att.attname = 'client_id'
    and not att.attisdropped
    and not exists (
      select 1
      from pg_constraint con
      where con.contype = 'f'
        and con.conrelid = cl.oid
        and con.confrelid = 'public.clients'::regclass
        and con.conkey = array[att.attnum]
    )
)
select
  k.schemat || '.' || k.tabela as tabela,
  k.co_sie_stanie,
  (xpath('/row/n/text()', query_to_xml(
    case when k.jest_uuid
      then format('select count(*) as n from %I.%I where %I = any(%L::uuid[])',
                  k.schemat, k.tabela, k.kolumna, cele.ids)
      else format('select count(*) as n from %I.%I where %I::text = any(%L::text[])',
                  k.schemat, k.tabela, k.kolumna, cele.ids)
    end, false, true, '')))[1]::text::bigint as wierszy
from kolumny k
cross join cele
order by wierszy desc, tabela;

-- 1c. Konta logowania przypisane do tych klientów. Rola 'client' (zaproszone
--     osoby i linki z hasłem) - zostaną usunięte. Konta agencji - zostają.
select
  c.slug as klient,
  u.email,
  u.role,
  case
    when u.role <> 'client' then 'zostaje (konto agencji)'
    when u.email ilike '%@link.patoagencja.com' then 'usunięte (link z hasłem)'
    else 'usunięte (zaproszona osoba)'
  end as co_sie_stanie,
  a.last_sign_in_at as ostatnie_logowanie
from public.users u
join public.clients c on c.id = u.client_id
left join auth.users a on a.id = u.id
where c.slug in ('olx', 'https-www-olx-pl', 'elfi')
order by c.slug, co_sie_stanie, u.email;

-- 1d. Czy publiczne demo pokazuje liczby jednego z tych klientów? Wiersz w
--     wyniku = tak: po usunięciu demo wróci do przykładowych danych.
select c.slug as klient, r.generated_at as demo_zapisane
from public.report_cache r
join public.clients c on c.id = r.client_id
where r.cache_key = 'demo-profile'
  and c.slug in ('olx', 'https-www-olx-pl', 'elfi');


-- =============================================================================
-- CZĘŚĆ 2 - USUNIĘCIE (jedna transakcja; po commit NIE DA SIĘ COFNĄĆ)
-- =============================================================================
begin;

-- Duzi klienci mają setki tysięcy wierszy reklam dzień po dniu; kasowanie
-- może potrwać. Bez limitu czasu tylko w tej transakcji.
set local statement_timeout = 0;

-- 2a. Konta logowania, które należały tylko do tych klientów: rola 'client'
--     z przypisanym jednym z nich (zaproszone osoby i linki z hasłem na
--     link.patoagencja.com). To musi być pierwsze: po usunięciu klienta ich
--     client_id byłby już pusty (SET NULL) i nie dałoby się ich znaleźć.
--     Razem z kontem znikają jego sesje i wiersz w public.users. Konta
--     agencji (admin, member) - nigdy.
delete from auth.users a
using public.users u
where u.id = a.id
  and u.role = 'client'
  and u.client_id in (
    select id from public.clients where slug in ('olx', 'https-www-olx-pl', 'elfi')
  );

-- 2b. Tabele, które same się nie wyczyszczą.
--     public.users (SET NULL): wiersze 'client' bez konta w auth.users - po
--     2a nie powinno być żadnego, to tylko asekuracja.
delete from public.users
where role = 'client'
  and client_id in (
    select id from public.clients where slug in ('olx', 'https-www-olx-pl', 'elfi')
  );

--     Każdy inny klucz do clients bez kaskady i każda kolumna client_id bez
--     klucza (w migracjach brak takich, więc zwykle nic się tu nie dzieje).
do $$
declare
  ids uuid[];
  k record;
  usunieto bigint;
begin
  select coalesce(array_agg(id), '{}'::uuid[]) into ids
  from public.clients
  where slug in ('olx', 'https-www-olx-pl', 'elfi');
  if cardinality(ids) = 0 then
    return;
  end if;

  for k in
    select ns.nspname as schemat, cl.relname as tabela, att.attname as kolumna,
           att.atttypid = 'uuid'::regtype as jest_uuid
    from pg_constraint con
    join pg_class cl on cl.oid = con.conrelid
    join pg_namespace ns on ns.oid = cl.relnamespace
    join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
    where con.contype = 'f'
      and con.confrelid = 'public.clients'::regclass
      and con.conparentid = 0
      and con.confdeltype <> 'c'
      and con.conrelid <> 'public.users'::regclass
    union
    select ns.nspname, cl.relname, att.attname, att.atttypid = 'uuid'::regtype
    from pg_class cl
    join pg_namespace ns on ns.oid = cl.relnamespace
    join pg_attribute att on att.attrelid = cl.oid
    where ns.nspname = 'public'
      and cl.relkind in ('r', 'p')
      and not cl.relispartition
      and att.attname = 'client_id'
      and not att.attisdropped
      and not exists (
        select 1
        from pg_constraint con
        where con.contype = 'f'
          and con.conrelid = cl.oid
          and con.confrelid = 'public.clients'::regclass
          and con.conkey = array[att.attnum]
      )
  loop
    if k.jest_uuid then
      execute format('delete from %I.%I where %I = any($1)', k.schemat, k.tabela, k.kolumna)
        using ids;
    else
      execute format('delete from %I.%I where %I::text = any($1)', k.schemat, k.tabela, k.kolumna)
        using ids::text[];
    end if;
    get diagnostics usunieto = row_count;
    raise notice '%.%: usunięte wiersze: %', k.schemat, k.tabela, usunieto;
  end loop;
end $$;

-- 2c. Sami klienci. Kaskada usuwa resztę: integracje z tokenami, dane reklam
--     i Analytics, kreacje, cele, alerty, raporty i linki, zaproszenia,
--     sprzedaż sklepu, koszty ręczne, monitoring strony, zapis demo.
delete from public.clients
where slug in ('olx', 'https-www-olx-pl', 'elfi');

commit;

-- 2d. Sprawdzenie: zostalo_olx_elfi = 0, a pozostali_klienci to wszyscy
--     pozostali (DRE, Sunew, ...).
select
  (select count(*)
   from public.clients
   where slug in ('olx', 'https-www-olx-pl', 'elfi')) as zostalo_olx_elfi,
  (select string_agg(slug, ', ' order by slug) from public.clients) as pozostali_klienci;
