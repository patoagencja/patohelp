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
