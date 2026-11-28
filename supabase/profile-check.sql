-- ═══════════════════════════════════════════════════
-- CheatTrace Profile Check — Supabase schema
-- Run once in Supabase → SQL Editor → New query → Run.
-- Safe to re-run.
-- ═══════════════════════════════════════════════════

-- ── cases ──
create table if not exists public.profile_check_cases (
  id                  text primary key,                 -- e.g. PC-7K3M9QX2
  status              text not null default 'scanned_unpaid'
                      check (status in ('scanned_unpaid', 'lead', 'contacted', 'closed', 'paid', 'complete')),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  client_email        text not null,
  client_token_hash   text not null,                    -- sha256 of the token held by the client's browser
  report_token_hash   text,                             -- sha256 of the token in the emailed report link

  subject             jsonb not null,                   -- first_name, age, city, region, country, usernames
  photo_path          text,                             -- object path in the private bucket
  photo_delete_after  timestamptz,
  photo_deleted_at    timestamptz,

  scan                jsonb not null,                   -- full raw scan output (admin only)
  preview             jsonb not null,                   -- counts shown before payment
  review              jsonb not null default '{}'::jsonb, -- admin match decisions
  report_text         text,

  payment_provider    text check (payment_provider in ('stripe', 'paystack')),
  payment_ref         text,
  amount              integer,
  currency            text,
  paid_at             timestamptz,
  completed_at        timestamptz,

  consent             jsonb not null
);

-- ── lead flow (added later; safe on an existing table) ──
-- lead: { name, email, phone, contact_method ('email' | 'text'), message, notified }
alter table public.profile_check_cases add column if not exists lead         jsonb;
alter table public.profile_check_cases add column if not exists lead_at      timestamptz;
alter table public.profile_check_cases add column if not exists contacted_at timestamptz;
alter table public.profile_check_cases add column if not exists closed_at    timestamptz;
-- scan notification to the investigator team (Formspree): true = sent, false = failed
alter table public.profile_check_cases add column if not exists scan_notified boolean;
alter table public.profile_check_cases drop constraint if exists profile_check_cases_status_check;
alter table public.profile_check_cases add constraint profile_check_cases_status_check
  check (status in ('scanned_unpaid', 'lead', 'contacted', 'closed', 'paid', 'complete'));

create index if not exists profile_check_cases_lead_idx on public.profile_check_cases (status, lead_at);
create index if not exists profile_check_cases_status_idx  on public.profile_check_cases (status, paid_at);
create index if not exists profile_check_cases_created_idx on public.profile_check_cases (created_at);
create index if not exists profile_check_cases_photo_idx   on public.profile_check_cases (photo_delete_after)
  where photo_path is not null;

create or replace function public.profile_check_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists profile_check_cases_touch on public.profile_check_cases;
create trigger profile_check_cases_touch
  before update on public.profile_check_cases
  for each row execute function public.profile_check_touch();

-- ── rate limits (IP addresses stored only as salted hashes) ──
create table if not exists public.profile_check_rate_limits (
  id          bigserial primary key,
  kind        text not null,                            -- 'scan' | 'admin_fail'
  ip_hash     text not null,
  created_at  timestamptz not null default now()
);

create index if not exists profile_check_rate_limits_lookup_idx
  on public.profile_check_rate_limits (kind, ip_hash, created_at);

-- ── lock both tables down ──
-- RLS on with NO policies = the public anon key can't read or write anything.
-- Only the server (service role key, in Vercel env vars) can access these tables.
alter table public.profile_check_cases       enable row level security;
alter table public.profile_check_rate_limits enable row level security;
revoke all on public.profile_check_cases       from anon, authenticated;
revoke all on public.profile_check_rate_limits from anon, authenticated;

-- ── private photo bucket ──
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-check-photos', 'profile-check-photos', false, 5242880, array['image/jpeg', 'image/png'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
-- No storage policies are created for this bucket, so only the service role can
-- upload, read or delete. The admin page views photos through short-lived signed URLs.
