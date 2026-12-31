-- A client's own events in the marketing calendar ("Kalendarz"): premieres,
-- sales, trade fairs, open days, product launches. The agency adds them; they
-- show next to the built-in Polish occasions with the same lead-time phases
-- (driven by `size`, like the built-in ones), countdown and styling, plus a
-- small "własne" tag.
--
-- One row per event. Dates are Europe/Warsaw calendar dates; a one-day event
-- has end_date = start_date.
--
-- Reads: the usual policy - agency users see every client, a client user
-- (password-link accounts included) only their own. Writes go through Server
-- Actions with the service role after the agency guard
-- (app/(dashboard)/[clientSlug]/kalendarz/actions.ts), so there are no
-- insert, update or delete policies: a client can never write here.
--
-- Until this runs the Kalendarz works exactly as before (built-in occasions
-- only) and agency users see a note that the database needs updating.
--
-- Idempotent: safe to run more than once.

create table if not exists public.calendar_custom_events (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  start_date date not null,
  end_date date not null,
  size text not null default 'srednie',
  note text,
  url text,
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The Kalendarz reads one client's events that haven't ended yet.
create index if not exists calendar_custom_events_client_end_idx
  on public.calendar_custom_events (client_id, end_date);

-- Same values and limits as lib/calendar/custom.ts.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'calendar_custom_events_size_check'
      and conrelid = 'public.calendar_custom_events'::regclass
  ) then
    alter table public.calendar_custom_events
      add constraint calendar_custom_events_size_check
      check (size in ('duze', 'srednie', 'male'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'calendar_custom_events_dates_check'
      and conrelid = 'public.calendar_custom_events'::regclass
  ) then
    alter table public.calendar_custom_events
      add constraint calendar_custom_events_dates_check
      check (end_date >= start_date and end_date - start_date <= 365);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'calendar_custom_events_lengths_check'
      and conrelid = 'public.calendar_custom_events'::regclass
  ) then
    alter table public.calendar_custom_events
      add constraint calendar_custom_events_lengths_check
      check (
        char_length(btrim(name)) between 1 and 120
        and (note is null or char_length(note) <= 500)
        and (url is null or (char_length(url) <= 500 and url ~* '^https?://'))
      );
  end if;
end $$;

alter table public.calendar_custom_events enable row level security;

-- Same rule as ads_daily / creative_approvals: the helpers sit in
-- sub-selects so Postgres evaluates them once per query instead of once per
-- row.
drop policy if exists calendar_custom_events_select on public.calendar_custom_events;
create policy calendar_custom_events_select on public.calendar_custom_events
  for select to authenticated
  using ((select public.is_agency_user()) or client_id = (select public.current_client_id()));

notify pgrst, 'reload schema';
