-- Demo requests from the sales landing page (kaleidodata.com, app/kaleido):
-- the "Umów 15-min rozmowę" form. The Server Action inserts one row per
-- request with the service role and e-mails it to LEADS_NOTIFY_EMAIL; either
-- one is enough for the visitor to see "Dzięki!".
--
-- Personal data (a name, an e-mail address), so nobody but the service role
-- touches it: RLS on and no policies at all - no client, no agency user, no
-- anonymous visitor can read or write it through the API. Read it in the
-- Supabase dashboard (Table Editor / SQL Editor):
--   select created_at, name, email, company, website, ad_budget, message
--     from public.landing_leads order by created_at desc;
--
-- The visitor's IP is never stored: ip_hash is a salted sha256 of it
-- (lib/landing/lead.ts), enough to spot one sender flooding the form.
-- Lengths and the budget values match lib/landing/lead.ts.
--
-- Idempotent: safe to run more than once.

create table if not exists public.landing_leads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text,
  email text not null,
  company text,
  website text,
  ad_budget text,
  message text,
  ip_hash text,
  user_agent text
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'landing_leads_lengths_check'
      and conrelid = 'public.landing_leads'::regclass
  ) then
    alter table public.landing_leads
      add constraint landing_leads_lengths_check
      check (
        char_length(email) between 3 and 254
        and (name is null or char_length(name) <= 120)
        and (company is null or char_length(company) <= 160)
        and (website is null or char_length(website) <= 300)
        and (message is null or char_length(message) <= 2000)
        and (ip_hash is null or char_length(ip_hash) = 64)
        and (user_agent is null or char_length(user_agent) <= 400)
      );
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'landing_leads_ad_budget_check'
      and conrelid = 'public.landing_leads'::regclass
  ) then
    alter table public.landing_leads
      add constraint landing_leads_ad_budget_check
      check (ad_budget is null or ad_budget in ('do-10k', '10-50k', '50-200k', '200k-plus'));
  end if;
end $$;

create index if not exists landing_leads_created_at_idx on public.landing_leads (created_at desc);

-- Service role only (it bypasses RLS); no policies on purpose.
alter table public.landing_leads enable row level security;

notify pgrst, 'reload schema';
