-- =============================================================================
-- KOMPLET migracji z 31.12.2026 (0050-0053): akceptacja kreacji (0050, 0053),
-- własne wydarzenia w kalendarzu (0051), „Zapytaj nas” (0052).
-- Wklej w Supabase -> SQL Editor w całości i uruchom. Idempotentne - ponowne
-- uruchomienie niczego nie psuje. Nie zmienia żadnych istniejących danych.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 0050_creative_approvals.sql
-- ---------------------------------------------------------------------------
-- Creative approvals ("Do akceptacji"): the agency uploads ad designs
-- (images and short videos) for a client; the client approves each one or
-- asks for changes with a comment, and the agency gets an e-mail about it.
--
-- One row per file. Files that share a batch_id were sent together as one
-- "zestaw" (batch_name is its optional label). The file lives in the private
-- Storage bucket "creative-approvals" under
--   <client_id>/<batch_id>/<file id>.<ext>
-- and is only ever shown through short-lived signed URLs made server-side.
--
-- Reads: the usual policy - agency users see every client, a client user
-- (password-link accounts included) only their own. Writes go through Server
-- Actions with the service role after a guard (the agency uploads and
-- withdraws, the client's own users decide), so there are no insert, update
-- or delete policies. A decision is only ever written onto a pending row.
--
-- Until this runs the app hides the tab from clients and tells agency users
-- that the database needs updating; nothing else depends on it.
--
-- Idempotent: safe to run more than once.

create table if not exists public.creative_approvals (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  batch_id uuid not null,
  batch_name text,
  title text not null,
  caption text,
  placement text,
  storage_path text not null,
  mime_type text not null,
  size_bytes bigint not null,
  status text not null default 'pending',
  comment text,
  decided_by uuid references public.users (id) on delete set null,
  decided_at timestamptz,
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create unique index if not exists creative_approvals_storage_path_key
  on public.creative_approvals (storage_path);
-- The tab and the nav badge: one client's rows, pending first, newest first.
create index if not exists creative_approvals_client_status_idx
  on public.creative_approvals (client_id, status, created_at desc);

-- Same values and limits as lib/approvals/rules.ts.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'creative_approvals_status_check'
      and conrelid = 'public.creative_approvals'::regclass
  ) then
    alter table public.creative_approvals
      add constraint creative_approvals_status_check
      check (status in ('pending', 'approved', 'changes_requested'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'creative_approvals_placement_check'
      and conrelid = 'public.creative_approvals'::regclass
  ) then
    alter table public.creative_approvals
      add constraint creative_approvals_placement_check
      check (placement is null or placement in ('meta_feed', 'meta_stories', 'google_display'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'creative_approvals_decision_check'
      and conrelid = 'public.creative_approvals'::regclass
  ) then
    -- A decided row always says when; a pending one never does. Asking for
    -- changes without saying which is not a decision the agency can act on.
    alter table public.creative_approvals
      add constraint creative_approvals_decision_check
      check (
        (status = 'pending') = (decided_at is null)
        and (status <> 'changes_requested' or char_length(btrim(coalesce(comment, ''))) > 0)
      );
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'creative_approvals_lengths_check'
      and conrelid = 'public.creative_approvals'::regclass
  ) then
    alter table public.creative_approvals
      add constraint creative_approvals_lengths_check
      check (
        char_length(title) between 1 and 120
        and (caption is null or char_length(caption) <= 2200)
        and (comment is null or char_length(comment) <= 2000)
        and (batch_name is null or char_length(batch_name) <= 120)
        and char_length(storage_path) <= 300
      );
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'creative_approvals_file_check'
      and conrelid = 'public.creative_approvals'::regclass
  ) then
    alter table public.creative_approvals
      add constraint creative_approvals_file_check
      check (
        mime_type in (
          'image/jpeg', 'image/png', 'image/webp', 'image/gif',
          'video/mp4', 'video/quicktime', 'video/webm'
        )
        and size_bytes > 0
        and size_bytes <= 52428800
      );
  end if;
end $$;

alter table public.creative_approvals enable row level security;

-- Same rule as ads_daily / manual_ad_costs: the helpers sit in sub-selects
-- so Postgres evaluates them once per query instead of once per row.
drop policy if exists creative_approvals_select on public.creative_approvals;
create policy creative_approvals_select on public.creative_approvals
  for select to authenticated
  using ((select public.is_agency_user()) or client_id = (select public.current_client_id()));

-- The files: a private bucket with the same type and size limits as the app
-- (10 MB per image is checked by the app; the bucket caps everything at the
-- 50 MB video limit). Uploads use signed upload URLs minted by the service
-- role, so no insert policy is needed.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'creative-approvals',
  'creative-approvals',
  false,
  52428800,
  array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif',
    'video/mp4', 'video/quicktime', 'video/webm'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Defence in depth: the panel signs URLs server-side with the service role,
-- but a signed-in user reading the bucket directly still only reaches their
-- own client's folder (agency users: every folder).
drop policy if exists creative_approvals_objects_select on storage.objects;
create policy creative_approvals_objects_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'creative-approvals'
    and (
      (select public.is_agency_user())
      or (storage.foldername(name))[1] = (select public.current_client_id())::text
    )
  );

notify pgrst, 'reload schema';


-- ---------------------------------------------------------------------------
-- 0051_calendar_custom_events.sql
-- ---------------------------------------------------------------------------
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


-- ---------------------------------------------------------------------------
-- 0052_client_questions.sql
-- ---------------------------------------------------------------------------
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


-- ---------------------------------------------------------------------------
-- 0053_creative_approval_versions.sql
-- ---------------------------------------------------------------------------
-- Creative approvals, step 2: versions. When the client asks for changes
-- ("Poprawki"), the agency sends a corrected file as a NEW row that points
-- at the one it replaces. The earlier row keeps its status and the client's
-- comment, so the whole history (version 1 with its comment, version 2, ...)
-- stays viewable in the preview, and the client sees what they asked for
-- last time next to the new version.
--
--   parent_id  the version this one replaces (null for a first version)
--   version    1 for a first version, the parent's + 1 after that
--
-- A version keeps its parent's zestaw (batch_id / batch_name) and is written
-- by a Server Action with the service role after the agency guard - the
-- table still has no write policies (migration 0050). Only a row marked
-- "Poprawki" that has no newer version yet can get one; the partial unique
-- index makes a double click land once.
--
-- Until this runs the app keeps the step-1 behaviour and hides "Wyślij
-- poprawioną wersję"; nothing else depends on it.
--
-- Idempotent: safe to run more than once. Needs 0050_creative_approvals.sql.

alter table public.creative_approvals
  add column if not exists parent_id uuid references public.creative_approvals (id) on delete set null;
alter table public.creative_approvals
  add column if not exists version integer not null default 1;

-- One newer version per version: the chain never forks.
create unique index if not exists creative_approvals_parent_key
  on public.creative_approvals (parent_id)
  where parent_id is not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'creative_approvals_version_check'
      and conrelid = 'public.creative_approvals'::regclass
  ) then
    -- Not tied to parent_id: a parent removed with its client (set null)
    -- must not make the child's row invalid.
    alter table public.creative_approvals
      add constraint creative_approvals_version_check
      check (version between 1 and 999 and (parent_id is null or parent_id <> id));
  end if;
end $$;

notify pgrst, 'reload schema';


