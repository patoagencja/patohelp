-- "Wygląd panelu", part two: the client's app icon and the white-label
-- switch. Idempotent - safe to re-run.
--
-- app_icon: the square image the browser tab, the iPhone home screen and the
-- installed phone app show for the client's panel - either a separate icon
-- the agency picked, or the logo when the logo itself is square. Written
-- only by the settings Server Action after it fetched the image and read its
-- real format and size (lib/branding/app-icon.ts), because a manifest that
-- promises a square PNG and serves a wide wordmark makes Chrome refuse to
-- install the app. Shape: {"url": "https://...", "type": "image/png" |
-- "image/webp" | "image/svg+xml", "size": 512 | null, "from": "icon" |
-- "logo"}. Null keeps Kaleido's icons.
--
-- white_label: hides the "Przygotowane przez pato" mark (footer, watermark,
-- presentation header) in the client's panel, for agencies reselling it.
-- Default off.
--
-- Both are set by agency users only, through the settings Server Action
-- (service-role client, after the agency guard), so no new RLS policy is
-- needed: the existing clients SELECT policies let a client user read their
-- own row, and the public manifest route reads with the service role.

alter table public.clients add column if not exists app_icon jsonb;
alter table public.clients add column if not exists white_label boolean not null default false;

-- The URL lands in <link href> and the manifest: https only, bounded like
-- logo_url (0031). The app re-validates the whole shape on every read.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'clients_app_icon_shape'
      and conrelid = 'public.clients'::regclass
  ) then
    alter table public.clients
      add constraint clients_app_icon_shape
      check (
        app_icon is null
        or (
          jsonb_typeof(app_icon) = 'object'
          and app_icon->>'url' ~ '^https://[^\s]+$'
          and char_length(app_icon->>'url') <= 500
          and app_icon->>'type' in ('image/png', 'image/webp', 'image/svg+xml')
          and app_icon->>'from' in ('icon', 'logo')
        )
      );
  end if;
end $$;
