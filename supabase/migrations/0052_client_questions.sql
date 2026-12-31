-- "Zapytaj nas": a client asks the agency a question right from the card it
-- is about (a KPI tile, the main chart, a campaign row, an alert). The
-- agency gets an e-mail with a link back to that place and the date range,
-- and marks the question "Odpisaliśmy" (with an optional note the client
-- sees) in "Pytania klientów" on /clients.
--
-- One row per question. `context` is what the card attached, cut down by
-- lib/ask-us/rules.ts (sanitizeContext): page, card, label, metric, range,
-- campaign or alert id.
--
-- Reads: the usual policy - agency users see every client, a client user
-- (password-link accounts included) only their own. Writes go through Server
-- Actions with the service role after a guard (the client's own users ask,
-- at most 10 a day; agency users answer), so there are no insert, update or
-- delete policies.
--
-- Until this runs the app hides "Zapytaj nas" everywhere and the agency's
-- list says the database needs updating; nothing else depends on it.
--
-- Idempotent: safe to run more than once.

create table if not exists public.client_questions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  asked_by uuid references public.users (id) on delete set null,
  context jsonb not null default '{}'::jsonb,
  question text not null,
  status text not null default 'open',
  agency_note text,
  created_at timestamptz not null default now(),
  answered_at timestamptz
);

-- The client's own list and the daily limit: one client's rows, newest first.
create index if not exists client_questions_client_created_idx
  on public.client_questions (client_id, created_at desc);
-- The agency's list: every client, newest first.
create index if not exists client_questions_created_idx
  on public.client_questions (created_at desc);

-- Same values and limits as lib/ask-us/rules.ts.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'client_questions_status_check'
      and conrelid = 'public.client_questions'::regclass
  ) then
    alter table public.client_questions
      add constraint client_questions_status_check
      check (status in ('open', 'answered'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'client_questions_answered_check'
      and conrelid = 'public.client_questions'::regclass
  ) then
    -- An answered question always says when; an open one never does.
    alter table public.client_questions
      add constraint client_questions_answered_check
      check ((status = 'open') = (answered_at is null));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'client_questions_lengths_check'
      and conrelid = 'public.client_questions'::regclass
  ) then
    alter table public.client_questions
      add constraint client_questions_lengths_check
      check (
        char_length(btrim(question)) between 3 and 1000
        and (agency_note is null or char_length(agency_note) <= 1000)
      );
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'client_questions_context_check'
      and conrelid = 'public.client_questions'::regclass
  ) then
    alter table public.client_questions
      add constraint client_questions_context_check
      check (jsonb_typeof(context) = 'object' and pg_column_size(context) <= 4096);
  end if;
end $$;

alter table public.client_questions enable row level security;

-- Same rule as ads_daily / creative_approvals: the helpers sit in sub-selects
-- so Postgres evaluates them once per query instead of once per row.
drop policy if exists client_questions_select on public.client_questions;
create policy client_questions_select on public.client_questions
  for select to authenticated
  using ((select public.is_agency_user()) or client_id = (select public.current_client_id()));

notify pgrst, 'reload schema';
