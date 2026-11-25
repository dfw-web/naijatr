-- NAIJA TR: the referral program, brought back with new rules (server/referral/program.ts).
-- Run once in Supabase → SQL Editor, after 004_welcome_trial.sql. Safe to run again.
--
-- Reuses 002's referrals table and profiles.invite_code. Only signed-in FREE
-- accounts whose welcome trial has ended can invite; a friend counts once they
-- sign up with a never-seen inbox and confirm it; at 5 the referrer gets
-- 7 days of 👑 Premium, once per account (referral_completed).
--
-- Written by the server only (service role key). Signed-in users can read
-- their own rows (002's policies), and can't change any of this: 002 limited
-- what they may write on profiles to the Telegram columns.
-- Until this is run, the site simply shows no referral program.

-- ---- profiles: the one-time reward, the daily popup, what they've been told ----
alter table public.profiles add column if not exists referral_premium_until timestamptz;
alter table public.profiles add column if not exists referral_completed boolean not null default false;
alter table public.profiles add column if not exists referral_completed_at timestamptz;
-- "Never show this again" on the daily "Ads are back" popup (the account, not the device).
alter table public.profiles add column if not exists referral_popup_never boolean not null default false;
-- Counted referrals the referrer has had a "🎉 j*** joined" toast for.
alter table public.profiles add column if not exists referral_seen integer not null default 0;
-- The "👑 You unlocked 7 days of Premium!" popup has been seen: the program is gone for them.
alter table public.profiles add column if not exists referral_reward_seen boolean not null default false;
-- Salted hash of the last device id it used (never the id): no self-referral from the same device.
alter table public.profiles add column if not exists last_device_hash text;

create index if not exists profiles_referral_completed on public.profiles (referral_completed_at) where referral_completed;

-- ---- referrals: the invited device, and the friend's masked email (j***@gmail.com) ----
alter table public.referrals add column if not exists device_hash text;
alter table public.referrals add column if not exists referred_masked text;
create index if not exists referrals_device on public.referrals (device_hash, counted_at);
create index if not exists referrals_created on public.referrals (created_at);

-- RLS: unchanged and still on (002). New columns are server-only for writes.
alter table public.profiles enable row level security;
alter table public.referrals enable row level security;
