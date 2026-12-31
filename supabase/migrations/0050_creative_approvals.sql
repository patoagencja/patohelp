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
