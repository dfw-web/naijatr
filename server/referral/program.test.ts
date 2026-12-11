import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { beforeEach, describe, expect, it } from 'vitest'
import { handleReferral, readReferralEnv } from './handlers'
import { DAY_MS } from './rules'
import type { ProgramStore } from './store'
import { fakeProgram, fakeStore } from '../testing/referralStore'

/** The referral program (2026-11-25): who may invite, what counts, the abuse rules and the one-time reward. */

const NOW = Date.parse('2026-11-26T12:00:00+01:00')
const OLD = NOW - 60 * DAY_MS

const env = readReferralEnv({
  SUPABASE_URL: 'https://x.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
  ADMIN_PASSWORD: 'admin-pw',
  AD_FREE_EMAILS: 'owner@gmail.com',
  REFERRAL_SALT: 'salt',
  TRIAL_ENABLED: 'true',
  RESEND_API_KEY: 're_test',
  RESEND_FROM: 'NAIJA TR <hi@naijatr.com>',
})

let fake: ReturnType<typeof fakeStore>
let db: ReturnType<typeof fakeProgram>
let emails: { to: string[]; subject: string; text: string }[]
const fetchImpl = (async (_url: string, init?: RequestInit) => {
  emails.push(JSON.parse(String(init?.body)))
  return new Response('{}', { status: 200 })
}) as typeof fetch

beforeEach(() => {
  fake = fakeStore(NOW)
  db = fakeProgram(fake)
  emails = []
})

async function call(
  action: string,
  init: { token?: string; body?: unknown; ip?: string; device?: string; program?: ProgramStore | null } = {},
) {
  const req = Readable.from(init.body === undefined ? [] : [Buffer.from(JSON.stringify(init.body))]) as unknown as IncomingMessage
  req.method = init.body === undefined ? 'GET' : 'POST'
  req.url = `/api/referral/${action}`
  req.headers = {
    ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
    'x-forwarded-for': init.ip ?? '1.2.3.4',
    ...(init.device ? { 'x-device-id': init.device } : {}),
  }
  let status = 0
  let body = ''
  const res = {
    statusCode: 200,
    setHeader() {},
    end(text: string) {
      status = this.statusCode
      body = text
    },
  } as unknown as ServerResponse
  await handleReferral(env, action, req, res, {
    store: fake.store,
    trials: db.trials,
    program: init.program === undefined ? db.program : init.program,
    now: fake.clock.now,
    fetchImpl,
  })
  return { status, json: JSON.parse(body) as Record<string, any> }
}

const status = async (userId: string, opts: { ip?: string; device?: string } = {}) =>
  (await call('status', { token: `token-${userId}`, ip: opts.ip ?? '7.7.7.7', device: opts.device ?? `device-${userId}` })).json

/** An account made long ago whose welcome trial ended yesterday: may invite. */
function referrer(id = 'ada', email = `${id}@gmail.com`) {
  fake.addUser(id, email, OLD)
  db.trialUntil.set(id, new Date(fake.clock.now - DAY_MS).toISOString())
  return id
}

const codeOf = async (id: string) => {
  const link = (await status(id)).referral?.link as string
  return /\?ref=([A-Z0-9]+)$/.exec(link)![1]
}

/** A friend signs up with the link (on their own device and network unless told), confirmed or not. */
async function friendJoins(code: string, n: number, opts: { ip?: string; device?: string; confirmed?: boolean; email?: string } = {}) {
  const id = fake.addUser(`friend-${n}`, opts.email ?? `friend${n}@gmail.com`, fake.clock.now - 60_000, opts.confirmed ?? true)
  const claim = await call('claim', {
    token: `token-${id}`,
    body: { code, openedAt: fake.clock.now - 3_600_000 },
    ip: opts.ip ?? `10.0.0.${n}`,
    device: opts.device ?? `friend-device-${n}`,
  })
  return claim.json as { status: string; reason: string | null }
}

describe('who can use it', () => {
  it('a free account whose trial has ended: its link is https://www.naijatr.com/?ref=CODE', async () => {
    referrer()
    const { referral } = await status('ada')
    expect(referral).toMatchObject({ eligible: true, completed: false, rewardDue: false, popupNever: false, goal: 5, counted: 0, joined: [], premiumDays: 7 })
    expect(referral.link).toMatch(/^https:\/\/www\.naijatr\.com\/\?ref=[A-Z2-9]{6}$/)
  })

  it('the older 2-day trial, ended, counts the same', async () => {
    fake.addUser('old2', 'old2@gmail.com', OLD)
    db.trialUntil.set('old2', new Date(Date.parse('2026-11-12T00:00:00Z') + 2 * DAY_MS).toISOString())
    expect((await status('old2')).referral.eligible).toBe(true)
  })

  it('not while the trial runs, not for Premium, not for AD_FREE_EMAILS, not without a trial ever', async () => {
    fake.addUser('trial', 'trial@gmail.com', OLD)
    db.trialUntil.set('trial', new Date(NOW + DAY_MS).toISOString())
    fake.addUser('paid', 'paid@gmail.com', OLD)
    db.trialUntil.set('paid', new Date(NOW - 10 * DAY_MS).toISOString())
    await status('paid')
    fake.profiles.get('paid')!.ad_free_until = new Date(NOW + 20 * DAY_MS).toISOString()
    fake.addUser('owner', 'o.w.n.e.r@gmail.com', OLD)
    db.trialUntil.set('owner', new Date(NOW - 10 * DAY_MS).toISOString())
    // Made before the trial existed: never had one.
    fake.addUser('never', 'never@gmail.com', OLD)
    for (const id of ['trial', 'paid', 'owner', 'never']) {
      const { referral } = await status(id)
      expect({ id, eligible: referral.eligible, link: referral.link }).toEqual({ id, eligible: false, link: null })
    }
  })

  it('not for signed-out visitors', async () => {
    expect((await call('status')).json.referral).toBeUndefined()
  })

  it('without migration 007, there is no program and the status still works', async () => {
    referrer()
    const broken = Object.fromEntries(Object.keys(db.program).map((k) => [k, async () => Promise.reject(new Error('42703'))])) as unknown as ProgramStore
    const { status: code, json } = await call('status', { token: 'token-ada', program: broken })
    expect(code).toBe(200)
    expect(json).toMatchObject({ signedIn: true, referral: null, referralPremium: false })
  })
})

describe('what counts', () => {
  it('a new inbox that signs up and confirms: counted at once, no watching needed', async () => {
    const code = await codeOf(referrer())
    expect(await friendJoins(code, 1)).toMatchObject({ status: 'counted' })
    expect((await status('ada')).referral).toMatchObject({ counted: 1, joined: [{ name: 'f***@gmail.com' }] })
  })

  it('unconfirmed: pending, then counted on its next visit once confirmed', async () => {
    const code = await codeOf(referrer())
    expect(await friendJoins(code, 1, { confirmed: false })).toMatchObject({ status: 'pending' })
    await status('friend-1', { ip: '10.0.0.1', device: 'friend-device-1' })
    expect((await status('ada')).referral.counted).toBe(0)
    fake.users.get('friend-1')!.emailConfirmed = true
    await status('friend-1', { ip: '10.0.0.1', device: 'friend-device-1' })
    expect((await status('ada')).referral.counted).toBe(1)
    expect(fake.referrals.filter((r) => r.status === 'counted')).toHaveLength(1)
  })

  it('never an inbox NAIJA TR knows: a Gmail dot/+tag twin, a deleted account’s inbox, the referrer’s own, an old account', async () => {
    const code = await codeOf(referrer('ada', 'ada.obi@gmail.com'))
    // The referrer's own inbox, written another way.
    expect(await friendJoins(code, 1, { email: 'adaobi+films@googlemail.com' })).toMatchObject({ reason: 'same-inbox' })
    // An inbox with an account already (Gmail dots don't make a new one).
    fake.addUser('chi', 'chi@gmail.com', OLD)
    await status('chi')
    expect(await friendJoins(code, 2, { email: 'c.h.i+2@gmail.com' })).toMatchObject({ reason: 'duplicate-inbox' })
    // An inbox whose account was deleted: still in known_emails.
    db.known.set('gone@gmail.com', 'deleted-user')
    expect(await friendJoins(code, 3, { email: 'gone@gmail.com' })).toMatchObject({ reason: 'known-inbox' })
    // An account made long before the link was opened.
    fake.addUser('old', 'old@gmail.com', NOW - 30 * DAY_MS)
    expect((await call('claim', { token: 'token-old', body: { code } })).json).toMatchObject({ reason: 'not-new' })
    expect((await status('ada')).referral.counted).toBe(0)
  })

  it('invited friends still get their own welcome trial', async () => {
    const code = await codeOf(referrer())
    await friendJoins(code, 1)
    fake.users.get('friend-1')!.emailConfirmedAt = fake.clock.now - 30_000
    await status('friend-1', { ip: '10.0.0.1', device: 'friend-device-1' })
    expect(db.trialUntil.get('friend-1')).toBeTruthy()
    expect(Date.parse(db.trialUntil.get('friend-1')!)).toBeGreaterThan(NOW)
  })
})

describe('abuse rules', () => {
  it('no self-referral from the referrer’s own device', async () => {
    const code = await codeOf(referrer())
    // Ada's device is "device-ada" (her status calls).
    expect(await friendJoins(code, 1, { device: 'device-ada' })).toMatchObject({ status: 'rejected', reason: 'same-device' })
    expect((await status('ada')).referral.counted).toBe(0)
  })

  it('at most 2 counted a day from one network: more are held (suspected abuse)', async () => {
    const code = await codeOf(referrer())
    const results = []
    for (let n = 1; n <= 3; n++) results.push((await friendJoins(code, n, { ip: '9.9.9.9' })).status)
    expect(results).toEqual(['counted', 'counted', 'held'])
    expect(fake.referrals.find((r) => r.status === 'held')?.flags).toContain('ip-limit')
    // The next day, that network counts again.
    fake.clock.now += DAY_MS
    expect((await friendJoins(code, 4, { ip: '9.9.9.9' })).status).toBe('counted')
    expect((await status('ada')).referral.counted).toBe(3)
  })

  it('at most 2 counted a day from one device, on any network', async () => {
    const code = await codeOf(referrer())
    const results = []
    for (let n = 1; n <= 3; n++) results.push((await friendJoins(code, n, { device: 'one-phone' })).status)
    expect(results).toEqual(['counted', 'counted', 'held'])
    expect(fake.referrals.find((r) => r.status === 'held')?.flags).toContain('device-limit')
  })
})

describe('the reward at 5, and the program gone after it', () => {
  it('5 friends: 7 days of 👑 Premium from now, apart from ad_free_until, with an email; then gone for good', async () => {
    const code = await codeOf(referrer())
    for (let n = 1; n <= 4; n++) await friendJoins(code, n)
    let me = await status('ada')
    expect(me).toMatchObject({ premium: false, adFree: false })
    expect(me.referral).toMatchObject({ eligible: true, counted: 4 })
    expect(emails).toHaveLength(0)

    expect((await friendJoins(code, 5)).status).toBe('counted')
    me = await status('ada')
    const until = new Date(NOW + 7 * DAY_MS).toISOString()
    expect(me).toMatchObject({ premium: true, adFree: true, ownAdFree: true, adFreeUntil: until, trialOnly: false, referralPremium: true })
    expect(me.referral).toMatchObject({ eligible: false, completed: true, rewardDue: true, counted: 5, premiumUntil: until })
    expect(fake.profiles.get('ada')!.ad_free_until).toBeNull()
    expect(db.programs.get('ada')).toMatchObject({ referral_completed: true, referral_premium_until: until })
    expect(emails).toEqual([expect.objectContaining({ to: ['ada@gmail.com'], subject: '👑 You unlocked 7 days of Premium!' })])

    // The popup seen: no page, no link, no popup from now on.
    expect((await call('reward-seen', { token: 'token-ada', body: {} })).status).toBe(200)
    me = await status('ada')
    expect(me.referral).toMatchObject({ eligible: false, completed: true, rewardDue: false, link: null, joined: [], newJoins: [] })

    // A sixth friend: nothing more (one reward per account).
    await friendJoins(code, 6)
    fake.clock.now = NOW + 8 * DAY_MS
    me = await status('ada')
    expect(me).toMatchObject({ premium: false, adFree: false, referralPremium: false })
    expect(me.referral).toMatchObject({ eligible: false, completed: true, link: null })
    expect(emails).toHaveLength(1)
  })

  it('five while still in the trial: the reward waits until the trial has ended', async () => {
    fake.addUser('ada', 'ada@gmail.com', OLD)
    db.trialUntil.set('ada', new Date(NOW - DAY_MS).toISOString())
    const code = await codeOf('ada')
    // Back in a trial (say, its end moved): not eligible meanwhile.
    db.trialUntil.set('ada', new Date(NOW + DAY_MS).toISOString())
    for (let n = 1; n <= 5; n++) await friendJoins(code, n)
    expect((await status('ada')).referral).toMatchObject({ completed: false, eligible: false })
    fake.clock.now = NOW + 2 * DAY_MS
    const me = await status('ada')
    expect(me.referral).toMatchObject({ completed: true, rewardDue: true })
    expect(me.adFreeUntil).toBe(new Date(NOW + 9 * DAY_MS).toISOString())
  })
})

describe('the popup and the toasts', () => {
  it('"Never show this again" is kept on the account; the page stays', async () => {
    referrer()
    await status('ada')
    expect((await call('popup-never', { token: 'token-ada', body: {} })).status).toBe(200)
    expect((await status('ada')).referral).toMatchObject({ popupNever: true, eligible: true })
    expect((await call('popup-never', { body: {} })).status).toBe(401)
  })

  it('"🎉 f*** joined" once per friend: seen up to the number told', async () => {
    const code = await codeOf(referrer())
    await friendJoins(code, 1)
    await friendJoins(code, 2, { email: 'bola@yahoo.com' })
    expect((await status('ada')).referral.newJoins.map((j: { name: string }) => j.name)).toEqual(['f***@gmail.com', 'b***@yahoo.com'])
    await call('seen', { token: 'token-ada', body: { counted: 2 } })
    expect((await status('ada')).referral.newJoins).toEqual([])
    await friendJoins(code, 3)
    expect((await status('ada')).referral.newJoins).toHaveLength(1)
  })
})

describe('/admin/live numbers', () => {
  it('referrals today, completed accounts and suspected abuse', async () => {
    const code = await codeOf(referrer())
    for (let n = 1; n <= 3; n++) await friendJoins(code, n, { ip: '9.9.9.9' })
    await friendJoins(code, 4, { device: 'device-ada' })
    const { json } = await call('admin-premium', { token: 'admin-pw' })
    expect(json.referrals).toEqual({ countedToday: 2, completed: 0, completedToday: 0, suspectedToday: 2, suspected: 2 })
  })
})
