/**
 * The referral program's rules, as plain functions (tested on their own in
 * rules.test.ts): who counts, Gmail normalization, the ad-free reward and the
 * weekly mystery prize. The handlers (handlers.ts) read and write Supabase
 * around them.
 */
import { createHash, randomInt } from 'node:crypto'

export const DAY_MS = 24 * 60 * 60 * 1000
/** An invite link is remembered this long; the new account must be made within it. */
export const REF_TTL_MS = 7 * DAY_MS
/** Lagos is UTC+1 all year. */
const LAGOS_OFFSET_MS = 60 * 60 * 1000

export interface ReferralConfig {
  /** Counted referrals per ad-free unlock (REFERRAL_GOAL, default 5). */
  goal: number
  /** Days of ad-free per unlock (AD_FREE_DAYS, default 14). Never shown in promotions. */
  adFreeDays: number
  /** Counted referrals per network (IP hash), and per device, per Lagos day; more are held for review (REFERRAL_IP_DAILY_LIMIT, default 2). */
  ipDailyLimit: number
  /** Days of 👑 Premium for the one-time reward at `goal` (REFERRAL_PREMIUM_DAYS, default 7). */
  premiumDays: number
  /** Referrals counted from then on count towards the program (REFERRAL_PROGRAM_START; it came back on 2026-11-25). */
  programStart: number
  /** Permanently ad-free accounts (AD_FREE_EMAILS, comma-separated), normalized. */
  adFreeEmails: string[]
  /** Salt for IP hashes (REFERRAL_SALT; else derived from the service key). */
  salt: string
}

/** When the referral program came back with its new rules (2026-11-25, Lagos). */
export const DEFAULT_PROGRAM_START = '2026-11-25T00:00:00+01:00'

const positiveInt = (raw: string | undefined, fallback: number) => {
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? n : fallback
}

export function readReferralConfig(env: Record<string, string | undefined>): ReferralConfig {
  const salt = env.REFERRAL_SALT?.trim() || createHash('sha256').update(`referral-salt:${env.SUPABASE_SERVICE_ROLE_KEY ?? ''}`).digest('hex')
  return {
    goal: positiveInt(env.REFERRAL_GOAL, 5),
    adFreeDays: positiveInt(env.AD_FREE_DAYS, 14),
    ipDailyLimit: positiveInt(env.REFERRAL_IP_DAILY_LIMIT, 2),
    premiumDays: positiveInt(env.REFERRAL_PREMIUM_DAYS, 7),
    programStart: [env.REFERRAL_PROGRAM_START, DEFAULT_PROGRAM_START].map((raw) => Date.parse(raw?.trim() ?? '')).find(Number.isFinite)!,
    adFreeEmails: (env.AD_FREE_EMAILS ?? '')
      .split(',')
      .map((email) => normalizeEmail(email))
      .filter(Boolean),
    salt,
  }
}

const GMAIL = new Set(['gmail.com', 'googlemail.com'])

/**
 * One inbox, one address: lower case, and for Gmail no dots and no +tag
 * ("A.Da+films@googlemail.com" → "ada@gmail.com"). Other providers: lower case only.
 */
export function normalizeEmail(email: string): string {
  const trimmed = email.trim().toLowerCase()
  const at = trimmed.lastIndexOf('@')
  if (at <= 0) return trimmed
  const domain = trimmed.slice(at + 1)
  if (!GMAIL.has(domain)) return trimmed
  const local = trimmed.slice(0, at).split('+')[0].replace(/\./g, '')
  return `${local}@gmail.com`
}

/** A short salted hash of an IP: enough to spot many referrals from one network, never the IP. */
export const hashIp = (salt: string, ip: string) => createHash('sha256').update(`ip:${salt}:${ip}`).digest('hex').slice(0, 16)

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
/** A new invite code: 6 letters and digits, no look-alikes (0/O, 1/I). */
export const newInviteCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')
export const isInviteCode = (code: unknown): code is string => typeof code === 'string' && /^[A-Z0-9]{4,12}$/.test(code)

// ---- Ad-free ----

export interface AdFreeState {
  adFree: boolean
  /** When it ends (null: not ad-free, or permanently). */
  until: string | null
  permanent: boolean
}

export function adFreeState(email: string, adFreeUntil: string | null | undefined, config: ReferralConfig, now: number): AdFreeState {
  if (email && config.adFreeEmails.includes(normalizeEmail(email))) return { adFree: true, until: null, permanent: true }
  const until = adFreeUntil ? Date.parse(adFreeUntil) : NaN
  return Number.isFinite(until) && until > now
    ? { adFree: true, until: new Date(until).toISOString(), permanent: false }
    : { adFree: false, until: null, permanent: false }
}

/** Unlocks earned and not yet given: one per `goal` counted referrals. */
export const rewardsDue = (counted: number, granted: number, goal: number) => Math.max(0, Math.floor(counted / goal) - granted)

/** The new end of ad-free after `unlocks` more: added to what's left (stacking), or from now. */
export function extendAdFree(currentUntil: string | null | undefined, now: number, days: number, unlocks: number): string {
  const current = currentUntil ? Date.parse(currentUntil) : NaN
  const from = Number.isFinite(current) && current > now ? current : now
  return new Date(from + unlocks * days * DAY_MS).toISOString()
}

// ---- Who counts ----

export type ClaimRejection = 'self' | 'same-inbox' | 'same-device' | 'duplicate-inbox' | 'known-inbox' | 'not-new' | 'already' | 'unknown-code'

export interface ClaimInput {
  userId: string
  email: string
  /** When the account was created. */
  createdAt: number
  /** When the invite link was opened on this device (as the browser says; bounded by REF_TTL_MS). */
  openedAt: number | null
  referrer: { userId: string; emailNormalized: string | null; deviceHash?: string | null } | null
  /** Another account already has this inbox (normalized). */
  inboxTaken: boolean
  /** The first account ever seen with this inbox (known_emails, kept after a deletion), if known. */
  inboxFirstUser?: string | null
  /** This device's hashed id (X-Device-Id), if sent. */
  deviceHash?: string | null
  /** This account already has a referral row. */
  alreadyReferred: boolean
  now: number
}

/** Allowed to attach a friend's code? Only a new account, for a new inbox, that isn't the friend's own. */
export function checkClaim(input: ClaimInput): { ok: true } | { ok: false; reason: ClaimRejection; record: boolean } {
  if (input.alreadyReferred) return { ok: false, reason: 'already', record: false }
  if (!input.referrer) return { ok: false, reason: 'unknown-code', record: false }
  // New: made within the link's 7 days, and not before the link was opened (10 minutes' slack for clocks).
  const opened = input.openedAt !== null && Number.isFinite(input.openedAt) ? Math.max(input.openedAt, input.now - REF_TTL_MS) : input.now - REF_TTL_MS
  if (input.createdAt < opened - 10 * 60_000 || input.createdAt < input.now - REF_TTL_MS) return { ok: false, reason: 'not-new', record: false }
  // Recorded (for the admin) from here on: the account can't be referred again.
  if (input.referrer.userId === input.userId) return { ok: false, reason: 'self', record: true }
  const inbox = normalizeEmail(input.email)
  if (input.referrer.emailNormalized && input.referrer.emailNormalized === inbox) return { ok: false, reason: 'same-inbox', record: true }
  if (input.deviceHash && input.referrer.deviceHash && input.deviceHash === input.referrer.deviceHash) return { ok: false, reason: 'same-device', record: true }
  if (input.inboxTaken) return { ok: false, reason: 'duplicate-inbox', record: true }
  // An inbox that had an account here before (deleted since, or a Gmail dot / +tag variant): not new to NAIJA TR.
  if (input.inboxFirstUser && input.inboxFirstUser !== input.userId) return { ok: false, reason: 'known-inbox', record: true }
  return { ok: true }
}

export interface CountInput {
  /** The referral's status now. */
  status: string
  emailConfirmed: boolean
  /** Referrals already counted today (Lagos) from this network. */
  countedFromIpToday: number
  /** Referrals already counted today (Lagos) from this device (0 when unknown). */
  countedFromDeviceToday?: number
  /** The network is the referrer's own (their last IP hash). */
  referrerSameIp: boolean
  /** Other referrals of this referrer from the same network. */
  siblingsSameIp: number
  /** Referrals this referrer got in the last hour. */
  claimsLastHour: number
  ipDailyLimit: number
}

/**
 * The invited account has confirmed its email: counted now, held for review
 * (over the network's or the device's daily limit), or nothing to do (not
 * pending, or not confirmed yet). Flags are for the admin.
 */
export function checkCount(input: CountInput): { result: 'counted' | 'held' | 'skip'; flags: string[] } {
  if (input.status !== 'pending' || !input.emailConfirmed) return { result: 'skip', flags: [] }
  const flags: string[] = []
  if (input.referrerSameIp) flags.push('referrer-network')
  if (input.siblingsSameIp >= 2) flags.push('shared-network')
  if (input.claimsLastHour >= 5) flags.push('burst')
  if (input.countedFromIpToday >= input.ipDailyLimit) return { result: 'held', flags: [...flags, 'ip-limit'] }
  if ((input.countedFromDeviceToday ?? 0) >= input.ipDailyLimit) return { result: 'held', flags: [...flags, 'device-limit'] }
  return { result: 'counted', flags }
}

// ---- Weeks (Monday 00:00 → Sunday 23:59, Lagos) ----

export interface Week {
  /** "2026-11-02": the Monday, Lagos date. */
  key: string
  start: number
  end: number
}

export function lagosWeek(now: number): Week {
  const local = new Date(now + LAGOS_OFFSET_MS)
  const sinceMonday = (local.getUTCDay() + 6) % 7
  const mondayLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - sinceMonday)
  const start = mondayLocal - LAGOS_OFFSET_MS
  return { key: new Date(mondayLocal).toISOString().slice(0, 10), start, end: start + 7 * DAY_MS }
}

/** The week starting on Monday `key` ("YYYY-MM-DD"), or null for anything else. */
export function weekOf(key: string): Week | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null
  const mondayLocal = Date.parse(`${key}T00:00:00Z`)
  if (!Number.isFinite(mondayLocal) || new Date(mondayLocal).getUTCDay() !== 1) return null
  const start = mondayLocal - LAGOS_OFFSET_MS
  return { key, start, end: start + 7 * DAY_MS }
}

/** The start of this month in Lagos, as a UTC time. */
export function lagosMonthStart(now: number): number {
  const local = new Date(now + LAGOS_OFFSET_MS)
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - LAGOS_OFFSET_MS
}

/** Days a paid grant may add at once (about 10 years). */
export const MAX_GRANT_DAYS = 3650

/** The start of today in Lagos, as a UTC time. */
export function lagosDayStart(now: number): number {
  const local = new Date(now + LAGOS_OFFSET_MS)
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - LAGOS_OFFSET_MS
}

export interface Ranked {
  userId: string
  count: number
  /** When they reached that count (their last counted referral this week): earlier wins a tie. */
  reachedAt: number
}

/** Counted referrals in a week, most first; a tie goes to whoever got there first. */
export function rankWeek(rows: { referrer_id: string; counted_at: string | null }[], week: Week): Ranked[] {
  const byUser = new Map<string, Ranked>()
  for (const row of rows) {
    const at = row.counted_at ? Date.parse(row.counted_at) : NaN
    if (!(at >= week.start && at < week.end)) continue
    const entry = byUser.get(row.referrer_id) ?? { userId: row.referrer_id, count: 0, reachedAt: 0 }
    entry.count += 1
    entry.reachedAt = Math.max(entry.reachedAt, at)
    byUser.set(row.referrer_id, entry)
  }
  return [...byUser.values()].sort((a, b) => b.count - a.count || a.reachedAt - b.reachedAt)
}

/** The week's winner: the top of the ranking, leaving out the disqualified. */
export const weeklyWinner = (ranking: Ranked[], disqualified: Set<string>) => ranking.find((r) => !disqualified.has(r.userId)) ?? null

// ---- The referral program (2026-11-25): who may invite, and the one-time reward ----

/** Flags that mark a referral as suspected abuse on /admin/live (the same device or network). */
export const ABUSE_FLAGS = ['referrer-network', 'shared-network', 'ip-limit', 'device-limit', 'burst']

export interface EligibilityInput {
  email: string
  /** profiles.ad_free_until (paid, Give ad-free, old referral unlocks). */
  adFreeUntil: string | null | undefined
  /** profiles.welcome_trial_until (null: never had a trial). */
  trialUntil: string | null | undefined
  /** profiles.referral_premium_until. */
  referralPremiumUntil?: string | null
  completed: boolean
  config: ReferralConfig
  now: number
}

export type Ineligible = 'permanent' | 'premium' | 'no-trial' | 'in-trial' | 'completed'

/**
 * Who may use the referral program: a signed-in FREE account whose welcome
 * trial (7-day, or the older 2-day) has ended. Not Premium (paid, AD_FREE_EMAILS,
 * the reward itself), not still in the trial, not an account that never had
 * one, and never again once it has completed the program.
 */
export function referralEligibility(input: EligibilityInput): { eligible: true } | { eligible: false; reason: Ineligible } {
  const { now } = input
  if (input.completed) return { eligible: false, reason: 'completed' }
  if (input.email && input.config.adFreeEmails.includes(normalizeEmail(input.email))) return { eligible: false, reason: 'permanent' }
  const running = (iso: string | null | undefined) => {
    const end = iso ? Date.parse(iso) : NaN
    return Number.isFinite(end) && end > now
  }
  if (running(input.adFreeUntil) || running(input.referralPremiumUntil)) return { eligible: false, reason: 'premium' }
  const trialEnd = input.trialUntil ? Date.parse(input.trialUntil) : NaN
  if (!Number.isFinite(trialEnd)) return { eligible: false, reason: 'no-trial' }
  if (trialEnd > now) return { eligible: false, reason: 'in-trial' }
  return { eligible: true }
}

/** The later of two end dates (either may be missing). */
export function laterOf(a: string | null | undefined, b: string | null | undefined): string | null {
  const ta = a ? Date.parse(a) : NaN
  const tb = b ? Date.parse(b) : NaN
  if (!Number.isFinite(ta)) return Number.isFinite(tb) ? b! : null
  if (!Number.isFinite(tb)) return a!
  return tb > ta ? b! : a!
}

/** "john@gmail.com" → "j***@gmail.com": enough for a friend to recognise, never the address. */
export function maskEmail(email: string): string {
  const trimmed = email.trim().toLowerCase()
  const at = trimmed.lastIndexOf('@')
  if (at <= 0) return '***'
  return `${trimmed[0]}***${trimmed.slice(at)}`
}

/** The referrals that count towards the program: counted, from its start on. */
export const programCounted = <T extends { status: string; counted_at: string | null }>(rows: T[], config: ReferralConfig): T[] =>
  rows.filter((r) => r.status === 'counted' && r.counted_at !== null && Date.parse(r.counted_at) >= config.programStart)
