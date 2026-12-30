-- The agency's permanent identities, one row per platform: the token every
-- client is connected through once they grant it read access in their own
-- account (lib/connections/identities.ts).
--   meta_ads    Business Manager system user token (never expires). Saved
--               when an agency user pastes a system user token that can read
--               META_AGENCY_BUSINESS_ID.
--   google_ads  The agency's own Google refresh token that reaches the MCC
--               (GOOGLE_ADS_LOGIN_CUSTOMER_ID). Saved when an agency user
--               connects Google Ads with such an account.
-- GA4 needs no row: its service account key lives in GOOGLE_SERVICE_ACCOUNT_JSON.
--
-- credentials_encrypted is AES-256-GCM ciphertext (lib/integrations/encryption.ts),
-- like integrations.credentials_encrypted - never a raw token. `identity` is
-- display only: the system user's id / the Google account's e-mail.
--
-- Tokens, so nobody but the service role touches it: RLS on and no policies
-- at all - no client, no agency user, no anonymous visitor can read or write
-- it through the API. Without this table the app finds the identities among
-- stored integrations instead, so running it is not required for anything
-- to work; it makes "which token is the agency's" explicit.
--
-- Idempotent: safe to run more than once.

create table if not exists public.agency_credentials (
  provider text primary key,
  credentials_encrypted text not null,
  identity text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'agency_credentials_provider_check'
      and conrelid = 'public.agency_credentials'::regclass
  ) then
    alter table public.agency_credentials
      add constraint agency_credentials_provider_check
      check (provider in ('meta_ads', 'google_ads'));
  end if;
end $$;

-- Service role only (it bypasses RLS); no policies on purpose.
alter table public.agency_credentials enable row level security;

notify pgrst, 'reload schema';
