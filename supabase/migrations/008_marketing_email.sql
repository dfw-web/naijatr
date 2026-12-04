-- NAIJA TR: marketing emails (server/referral/mailing.ts). The Christmas promo first.
-- Run once in Supabase → SQL Editor. Safe to run again.
--
-- - profiles.marketing_opt_out: the account clicked "Unsubscribe" (in an email,
--   or Gmail's own unsubscribe button). Every marketing email skips it, for good.
-- - email_events: one row per email sent, opened (the tracking image), Telegram
--   button clicked and unsubscribe, per campaign. /admin/live counts them.
--   "sent" rows also make a send resumable: nobody gets the same campaign twice.
-- Written by the server only (service role key); RLS on, no policies.

alter table public.profiles add column if not exists marketing_opt_out boolean not null default false;
alter table public.profiles add column if not exists marketing_opt_out_at timestamptz;
create index if not exists profiles_marketing_opt_out on public.profiles (user_id) where marketing_opt_out;

create table if not exists public.email_events (
  id bigserial primary key,
  campaign text not null,
  user_id uuid,
  event text not null check (event in ('sent', 'open', 'click', 'unsubscribe')),
  created_at timestamptz not null default now()
);
create index if not exists email_events_campaign on public.email_events (campaign, event, user_id);
alter table public.email_events enable row level security;

-- Totals and distinct people per campaign and event, for /admin/live.
create or replace view public.email_campaign_stats with (security_invoker = true) as
  select campaign, event, count(*)::int as total, count(distinct user_id)::int as people
  from public.email_events
  group by campaign, event;
