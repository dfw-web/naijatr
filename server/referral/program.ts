import type { IncomingMessage } from 'node:http'
import {
  ABUSE_FLAGS,
  checkCount,
  DAY_MS,
  hashIp,
  lagosDayStart,
  maskEmail,
  programCounted,
  referralEligibility,
  type ReferralConfig,
} from './rules.js'
import type { AuthUser, Profile, ProgramProfile, ProgramStore, Referral, ReferralStore } from './store.js'

/**
 * The referral program, brought back on 2026-11-25 with new rules:
 *
 * - Who: signed-in FREE accounts whose welcome trial has ended (rules.ts
 *   referralEligibility). Not Premium, not in the trial, not AD_FREE_EMAILS,
 *   not an account that never had a trial; and never again once completed.
 * - A friend counts when they sign up with a never-seen inbox through the link
 *   and confirm their email (no watching needed). Gmail dots and +tags are the
 *   same inbox; no self-referral (same inbox, same device); at most 2 counted
 *   a day from one device or one network: more are held for review.
 * - At 5: 7 days of 👑 Premium (profiles.referral_premium_until, apart from
 *   ad_free_until), once per account (referral_completed).
 *
 * Needs migration 007; without it (any ProgramStore call fails) there's no
 * program on the site and the rest of /api/referral works as before.
 */

export interface ProgramContext {
  config: ReferralConfig
  store: ReferralStore
  program: ProgramStore
  siteUrl: string
  now: number
  /** "👑 You unlocked 7 days of Premium!" by email (Resend), if set up. */
  sendRewardEmail: (userId: string, until: string) => Promise<void>
}

const header = (req: IncomingMessage, name: string) => {
  const value = req.headers[name]
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? ''
}

/** The device's hashed id (X-Device-Id), or null. */
export function deviceHashOf(req: IncomingMessage, salt: string): string | null {
  const id = header(req, 'x-device-id').slice(0, 100)
  return id ? hashIp(salt, `device:${id}`) : null
}

/** One friend who joined: "j***@gmail.com", and when they counted. */
export interface Joined {
  name: string
  at: string
}

/** What the status answer says about the program (status.referral). */
export interface ProgramInfo {
  eligible: boolean
  completed: boolean
  /** Completed and the "👑 You unlocked…" popup not seen yet. */
  rewardDue: boolean
  popupNever: boolean
  goal: number
  /** Friends joined so far (at most the goal). */
  counted: number
  joined: Joined[]
  /** Friends who joined since the last "🎉 … joined" toast. */
  newJoins: Joined[]
  link: string | null
  premiumDays: number
  premiumUntil: string | null
}

/**
 * The invited account's referral: counted now (its email is confirmed), held
 * (over the device's or network's daily limit), or left pending. Then the
 * referrer's reward, if that made 5. Returns the referral's status.
 */
export async function countReferral(ctx: ProgramContext, referral: Referral, user: AuthUser, ipHash: string, deviceHash: string | null): Promise<string> {
  if (referral.status !== 'pending' || !user.emailConfirmed) return referral.status
  const since = new Date(lagosDayStart(ctx.now)).toISOString()
  const [fromIp, fromDevice, referrer, referrerProgram, siblings] = await Promise.all([
    ctx.store.countedFromIp(ipHash, since),
    deviceHash ? ctx.program.countedFromDevice(deviceHash, since) : Promise.resolve(0),
    ctx.store.getProfile(referral.referrer_id),
    ctx.program.programOf(referral.referrer_id),
    ctx.store.referralsOf(referral.referrer_id),
  ])
  const verdict = checkCount({
    status: referral.status,
    emailConfirmed: user.emailConfirmed,
    countedFromIpToday: fromIp,
    countedFromDeviceToday: fromDevice,
    referrerSameIp: referrer?.last_ip_hash === ipHash,
    siblingsSameIp: siblings.filter((r) => r.id !== referral.id && r.ip_hash === ipHash).length,
    claimsLastHour: siblings.filter((r) => Date.parse(r.created_at) > ctx.now - 60 * 60_000).length,
    ipDailyLimit: ctx.config.ipDailyLimit,
  })
  if (verdict.result === 'skip') return referral.status
  // The referrer's own device, after all (the claim checked it too): held, never counted.
  const flags = deviceHash && referrerProgram?.last_device_hash === deviceHash ? [...verdict.flags, 'referrer-device'] : verdict.flags
  const result = flags.includes('referrer-device') ? 'held' : verdict.result
  const changed = await ctx.store.updateReferral(referral.id, 'pending', {
    status: result,
    flags,
    ip_hash: ipHash,
    counted_at: result === 'counted' ? new Date(ctx.now).toISOString() : null,
  })
  if (deviceHash) await ctx.program.setReferralExtras(referral.id, { device_hash: deviceHash }).catch(() => undefined)
  if (changed && result === 'counted') await rewardIfDue(ctx, referral.referrer_id)
  return changed ? result : 'counted'
}

/**
 * At `goal` friends: 7 days of 👑 Premium from now, once per account, and
 * only for an account that may use the program (else it waits until it can).
 */
export async function rewardIfDue(
  ctx: ProgramContext,
  referrerId: string,
  known?: { profile: Profile | null; program: ProgramProfile | null; referrals: Referral[]; trialUntil: string | null; email: string },
): Promise<string | null> {
  const [profile, program, referrals] = known
    ? [known.profile, known.program, known.referrals]
    : await Promise.all([ctx.store.getProfile(referrerId), ctx.program.programOf(referrerId), ctx.store.referralsOf(referrerId)])
  if (!profile || !program || program.referral_completed) return null
  if (programCounted(referrals, ctx.config).length < ctx.config.goal) return null
  const email = known?.email ?? (await ctx.store.emailOf(referrerId)) ?? ''
  const trialUntil = known ? known.trialUntil : await welcomeTrialOf(ctx, referrerId)
  const eligibility = referralEligibility({
    email,
    adFreeUntil: profile.ad_free_until,
    trialUntil,
    referralPremiumUntil: program.referral_premium_until,
    completed: program.referral_completed,
    config: ctx.config,
    now: ctx.now,
  })
  if (!eligibility.eligible) return null
  const until = new Date(ctx.now + ctx.config.premiumDays * DAY_MS).toISOString()
  if (!(await ctx.program.complete(referrerId, until, new Date(ctx.now).toISOString()))) return null
  await ctx.sendRewardEmail(referrerId, until).catch(() => undefined)
  return until
}

/** The referrer's welcome trial end (profiles.welcome_trial_until), read by the program store's own query. */
async function welcomeTrialOf(ctx: ProgramContext, userId: string): Promise<string | null> {
  return ctx.program.trialUntilOf(userId).catch(() => null)
}

/** The status answer's `referral`: eligibility, progress and what's to tell them. */
export async function programInfo(
  ctx: ProgramContext,
  user: AuthUser,
  profile: Profile,
  program: ProgramProfile,
  referrals: Referral[],
  trialUntil: string | null,
): Promise<ProgramInfo> {
  const { config } = ctx
  // Five friends meanwhile, while they couldn't use it yet (still in the trial, say): the reward now.
  if (!program.referral_completed) {
    const until = await rewardIfDue(ctx, user.id, { profile, program, referrals, trialUntil, email: user.email }).catch(() => null)
    if (until) program = { ...program, referral_completed: true, referral_completed_at: new Date(ctx.now).toISOString(), referral_premium_until: until }
  }
  const eligibility = referralEligibility({
    email: user.email,
    adFreeUntil: profile.ad_free_until,
    trialUntil,
    referralPremiumUntil: program.referral_premium_until,
    completed: program.referral_completed,
    config,
    now: ctx.now,
  })
  const rewardDue = program.referral_completed && !program.referral_reward_seen
  const shows = eligibility.eligible || rewardDue
  const counted = programCounted(referrals, config).sort((a, b) => Date.parse(a.counted_at!) - Date.parse(b.counted_at!))
  let joined: Joined[] = []
  if (shows && counted.length > 0) {
    const firsts = counted.slice(0, config.goal)
    const extras = new Map((await ctx.program.referralExtras(firsts.map((r) => r.id)).catch(() => [])).map((x) => [x.id, x]))
    joined = await Promise.all(
      firsts.map(async (r) => ({
        name: extras.get(r.id)?.referred_masked ?? maskEmail((await ctx.store.emailOf(r.referred_user_id).catch(() => null)) ?? ''),
        at: r.counted_at!,
      })),
    )
  }
  return {
    eligible: eligibility.eligible,
    completed: program.referral_completed,
    rewardDue,
    popupNever: program.referral_popup_never,
    goal: config.goal,
    counted: Math.min(counted.length, config.goal),
    joined,
    newJoins: shows ? joined.slice(Math.min(program.referral_seen, joined.length)) : [],
    link: shows && profile.invite_code ? `${ctx.siteUrl}/?ref=${profile.invite_code}` : null,
    premiumDays: config.premiumDays,
    premiumUntil: program.referral_premium_until,
  }
}

/** The signed-in account's answers to the program: "Never show this again", a toast seen, the reward popup seen. */
export async function programAck(ctx: ProgramContext, userId: string, action: string, body: Record<string, unknown>): Promise<boolean> {
  const program = await ctx.program.programOf(userId)
  if (!program) return false
  if (action === 'popup-never') {
    if (!program.referral_popup_never) await ctx.program.patchProgram(userId, { referral_popup_never: true })
    return true
  }
  const counted = programCounted(await ctx.store.referralsOf(userId), ctx.config).length
  if (action === 'seen') {
    const told = Number(body.counted)
    const seen = Math.min(counted, Number.isInteger(told) && told >= 0 ? told : counted)
    if (seen > program.referral_seen) await ctx.program.patchProgram(userId, { referral_seen: seen })
    return true
  }
  if (action === 'reward-seen') {
    if (!program.referral_completed) return false
    await ctx.program.patchProgram(userId, { referral_reward_seen: true, referral_seen: Math.max(program.referral_seen, counted) })
    return true
  }
  return false
}

/** /admin/live → the referral program's numbers. */
export const programStats = (ctx: ProgramContext) => ctx.program.stats(lagosDayStart(ctx.now), [...ABUSE_FLAGS, 'referrer-device'])
