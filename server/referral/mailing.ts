import { createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { normalizeEmail } from './rules.js'

/**
 * Marketing emails (supabase/migrations/008_marketing_email.sql), the
 * Christmas promo first. Through Resend's batch API, 100 per call with a pause
 * between calls, from RESEND_FROM with reply-to hello@naijatr.com.
 *
 * - GET  admin-xmas-email (ADMIN_PASSWORD): how many get it, how many already
 *   have, the subject and the email itself, and its numbers so far.
 * - POST admin-xmas-email { test: "a@b.com" }: one copy to that address.
 * - POST admin-xmas-email { confirm: <recipients> }: sends to everyone not sent
 *   yet, for up to ~40 seconds; the answer says how many are left (the page
 *   calls again). Logged as "sent" events, so nobody gets it twice.
 * - GET  mail?a=open|click&c=…&u=…&t=…: the tracking image, and the Telegram
 *   button (logged, then on to Telegram).
 * - GET  unsubscribe?u=…&t=…: a page with an Unsubscribe button; POST (that
 *   button, or Gmail's one-click unsubscribe) sets profiles.marketing_opt_out.
 *
 * Recipients: every account with a confirmed email (Premium, trial and
 * AD_FREE_EMAILS too), one per inbox, minus anyone who unsubscribed. Addresses
 * that bounced before are on Resend's suppression list, which never delivers
 * to them.
 */

export const XMAS_CAMPAIGN = 'xmas-2026'
/** Where the email's button leads (the official channel; old emails' taps land there too). */
const TELEGRAM_URL = 'https://t.me/naijatr'
const REPLY_TO = 'hello@naijatr.com'
const BATCH = 100
const PAUSE_MS = 1_000
/** A send stops starting batches after this, well inside the function's time limit; the page calls again. */
const TIME_BUDGET_MS = 40_000

export interface MailingEnv {
  url: string
  serviceKey: string
  adminPassword: string
  siteUrl: string
  resendKey: string
  resendFrom: string
  /** Signs the links in the emails (MAIL_SECRET, else the service key). */
  secret: string
}

export interface Recipient {
  userId: string
  email: string
}

export type MailEvent = 'sent' | 'open' | 'click' | 'unsubscribe'

export interface CampaignStats {
  sent: number
  opened: number
  clicked: number
  clicks: number
  unsubscribed: number
}

export interface MailStore {
  /** Every account with a confirmed email, one per inbox (the oldest account), not unsubscribed. */
  recipients(): Promise<Recipient[]>
  /** Users already sent this campaign. */
  sentTo(campaign: string): Promise<Set<string>>
  log(rows: { campaign: string; user_id: string | null; event: MailEvent }[]): Promise<void>
  optOut(userId: string): Promise<void>
  /** Inboxes (normalized) that unsubscribed: for the other marketing emails. */
  optedOutInboxes(): Promise<Set<string>>
  /** A user by email (any case, Gmail dots/+tags ignored), for a test send. */
  userIdOf(email: string): Promise<string | null>
  stats(campaign: string): Promise<CampaignStats>
}

// ---- Signed links ----

const base64url = (buffer: Buffer) => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export const signUser = (secret: string, userId: string) => base64url(createHmac('sha256', secret).update(`mail:${userId}`).digest()).slice(0, 22)

export function checkUser(secret: string, userId: string, token: string): boolean {
  if (!secret || !userId || !token) return false
  const want = Buffer.from(signUser(secret, userId))
  const given = Buffer.from(token)
  return want.length === given.length && timingSafeEqual(want, given)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function mailLinks(env: Pick<MailingEnv, 'siteUrl' | 'secret'>, campaign: string, userId: string) {
  const query = `c=${encodeURIComponent(campaign)}&u=${encodeURIComponent(userId)}&t=${signUser(env.secret, userId)}`
  return {
    open: `${env.siteUrl}/api/referral/mail?a=open&${query}`,
    telegram: `${env.siteUrl}/api/referral/mail?a=click&${query}`,
    unsubscribe: `${env.siteUrl}/api/referral/unsubscribe?u=${encodeURIComponent(userId)}&t=${signUser(env.secret, userId)}`,
  }
}

// ---- The Christmas email ----

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export const XMAS_SUBJECT = '🎄 Too many ads? Get NAIJA TR Premium for just ₦2,000 this Christmas'
export const XMAS_PREVIEW = 'Christmas discount: ₦2,500 → ₦2,000 for 1 month ad-free 👑'

const PERKS = [
  '⚽ Live football with no interruptions',
  '📱 Short dramas, binge without breaks',
  '📺 Your favourite TV shows & series',
  '🎬 New movies as they land on NAIJA TR this December',
  '👑 The Premium crown on your profile',
]
const MOVIES = ['Avengers: Doomsday', 'Dune: Part Three', 'Jumanji 3', 'Violent Night 2', 'Shrek 5', 'Werwulf']
const STEPS = ['Tap the button below to message us on Telegram', 'Pay ₦2,000', 'We activate your Premium within minutes']

export function xmasEmail(env: Pick<MailingEnv, 'siteUrl' | 'secret'>, userId: string, campaign = XMAS_CAMPAIGN) {
  const links = mailLinks(env, campaign, userId)
  const site = env.siteUrl
  const logo = `${site}/icons/icon-192.png`

  const text = [
    'Hi there 👋',
    '😩 Too many ads?',
    'This Christmas, get 👑 NAIJA TR Premium for just ₦2,000 instead of ₦2,500, for 1 full month with NO ADS.',
    `With Premium you enjoy:\n${PERKS.join('\n')}`,
    `🍿 December's most-talked-about movies:\n${MOVIES.map((m) => `• ${m}`).join('\n')}\nWatch for them on NAIJA TR as they become available.`,
    `🎁 How to get it:\n${STEPS.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
    `Get Premium for ₦2,000 → ${links.telegram}`,
    '⏳ Christmas offer, limited time only.',
    'Enjoy the season,\nThe NAIJA TR Team 🎄\nwww.naijatr.com · t.me/naijatr',
    `---\nYou're getting this because you signed up at naijatr.com.\nUnsubscribe: ${links.unsubscribe}`,
  ].join('\n\n')

  const p = (html: string, style = '') => `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:#e8e8e8;${style}">${html}</p>`
  const list = (items: string[]) =>
    items.map((item) => `<div style="font-size:16px;line-height:1.6;color:#e8e8e8;padding:2px 0">${escapeHtml(item)}</div>`).join('')
  const heading = (title: string) => `<p style="margin:24px 0 8px;font-size:17px;font-weight:700;color:#ffffff">${escapeHtml(title)}</p>`

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>${escapeHtml(XMAS_SUBJECT)}</title>
</head>
<body style="margin:0;padding:0;background:#0b0b0f;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#0b0b0f">${escapeHtml(XMAS_PREVIEW)}${'&#8204;&nbsp;'.repeat(60)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#0b0b0f;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#15151c;border-radius:14px;border:1px solid #26262f;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<tr><td align="center" style="padding:28px 24px 8px;">
<a href="${site}" style="text-decoration:none;color:#ffffff;">
<img src="${logo}" width="56" height="56" alt="NAIJA TR" style="display:block;margin:0 auto 10px;border-radius:12px;border:0;">
<span style="font-size:22px;font-weight:800;letter-spacing:1px;color:#ffffff;">NAIJA <span style="color:#e50914;">TR</span></span>
</a>
</td></tr>
<tr><td style="padding:16px 28px 8px;">
${p('Hi there 👋')}
${p('😩 Too many ads?', 'font-size:22px;font-weight:800;color:#ffffff')}
${p(`This Christmas, get 👑 <strong style="color:#ffffff">NAIJA TR Premium</strong> for just <strong style="color:#ffffff">₦2,000</strong> instead of <span style="text-decoration:line-through;color:#9a9aa5">₦2,500</span>, for 1 full month with <strong style="color:#ffffff">NO ADS</strong>.`)}
${heading('With Premium you enjoy:')}
${list(PERKS)}
${heading("🍿 December's most-talked-about movies:")}
${list(MOVIES.map((m) => `• ${m}`))}
<p style="margin:8px 0 0;font-size:14px;line-height:1.5;color:#9a9aa5">Watch for them on NAIJA TR as they become available.</p>
${heading('🎁 How to get it:')}
${list(STEPS.map((s, i) => `${i + 1}. ${s}`))}
</td></tr>
<tr><td align="center" style="padding:24px 28px 8px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="center" bgcolor="#e50914" style="border-radius:10px;background:#e50914;">
<a href="${links.telegram}" style="display:inline-block;padding:15px 30px;font-size:17px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">Get Premium for ₦2,000 →</a>
</td></tr></table>
</td></tr>
<tr><td style="padding:16px 28px 28px;">
${p('⏳ <strong style="color:#ffffff">Christmas offer, limited time only.</strong>', 'text-align:center')}
${p('Enjoy the season,<br>The NAIJA TR Team 🎄', 'margin-top:24px')}
<p style="margin:0;font-size:14px;color:#9a9aa5"><a href="${site}" style="color:#ff4d57;text-decoration:none">www.naijatr.com</a> · <a href="https://t.me/naijatr" style="color:#ff4d57;text-decoration:none">t.me/naijatr</a></p>
</td></tr>
</table>
<p style="max-width:560px;margin:16px auto 0;font-family:Arial,sans-serif;font-size:12px;line-height:1.5;color:#7a7a85;text-align:center">You're getting this because you signed up at naijatr.com. <a href="${links.unsubscribe}" style="color:#9a9aa5;text-decoration:underline">Unsubscribe</a>.</p>
<img src="${links.open}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px;">
</td></tr>
</table>
</body>
</html>`

  return {
    subject: XMAS_SUBJECT,
    text,
    html,
    headers: {
      'List-Unsubscribe': `<${links.unsubscribe}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  }
}

// ---- Supabase ----

export function supabaseMailStore(env: Pick<MailingEnv, 'url' | 'serviceKey'>, fetchImpl: typeof fetch = fetch): MailStore {
  const headers = (extra: Record<string, string> = {}) => ({
    apikey: env.serviceKey,
    Authorization: `Bearer ${env.serviceKey}`,
    'Content-Type': 'application/json',
    ...extra,
  })
  const rest = async <T>(path: string, init: RequestInit & { prefer?: string } = {}): Promise<T> => {
    const response = await fetchImpl(`${env.url}/rest/v1/${path}`, { ...init, headers: headers(init.prefer ? { Prefer: init.prefer } : {}) })
    if (!response.ok) throw new Error(`supabase ${response.status}: ${await response.text().catch(() => '')}`)
    const text = await response.text()
    return (text ? JSON.parse(text) : null) as T
  }
  /** Every row, 1000 at a time (PostgREST's page limit). */
  const all = async <T>(path: string): Promise<T[]> => {
    const rows: T[] = []
    for (let offset = 0; offset < 200_000; offset += 1000) {
      const page = await rest<T[]>(`${path}&order=id.asc&limit=1000&offset=${offset}`)
      rows.push(...page)
      if (page.length < 1000) break
    }
    return rows
  }
  const q = encodeURIComponent

  interface AuthRow {
    id: string
    email?: string
    email_confirmed_at?: string | null
    created_at?: string
    banned_until?: string | null
    deleted_at?: string | null
  }
  const users = async (): Promise<AuthRow[]> => {
    const list: AuthRow[] = []
    for (let page = 1; page <= 50; page++) {
      const response = await fetchImpl(`${env.url}/auth/v1/admin/users?page=${page}&per_page=1000`, { headers: headers() })
      if (!response.ok) throw new Error(`supabase ${response.status}`)
      const body = (await response.json().catch(() => null)) as { users?: AuthRow[] } | null
      const rows = body?.users ?? []
      list.push(...rows)
      if (rows.length < 1000) break
    }
    return list
  }
  const optedOutIds = async () =>
    new Set((await rest<{ user_id: string }[]>(`profiles?select=user_id&marketing_opt_out=is.true&limit=100000`)).map((row) => row.user_id))

  return {
    async recipients() {
      const [list, optedOut] = await Promise.all([users(), optedOutIds()])
      const now = Date.now()
      const byInbox = new Map<string, Recipient & { created: string }>()
      for (const user of list) {
        if (!user.email || !user.email_confirmed_at || user.deleted_at) continue
        if (user.banned_until && Date.parse(user.banned_until) > now) continue
        if (optedOut.has(user.id)) continue
        const inbox = normalizeEmail(user.email)
        const created = user.created_at ?? ''
        const known = byInbox.get(inbox)
        if (!known || created < known.created) byInbox.set(inbox, { userId: user.id, email: user.email.trim(), created })
      }
      // Oldest first: a stable order, so batches are the same on every call.
      return [...byInbox.values()].sort((a, b) => a.created.localeCompare(b.created) || a.userId.localeCompare(b.userId)).map(({ userId, email }) => ({ userId, email }))
    },
    async sentTo(campaign) {
      const rows = await all<{ user_id: string | null }>(`email_events?select=id,user_id&campaign=eq.${q(campaign)}&event=eq.sent`)
      return new Set(rows.flatMap((row) => (row.user_id ? [row.user_id] : [])))
    },
    async log(rows) {
      if (rows.length) await rest('email_events', { method: 'POST', prefer: 'return=minimal', body: JSON.stringify(rows) })
    },
    async optOut(userId) {
      const at = new Date().toISOString()
      await rest(`profiles?on_conflict=user_id`, {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: JSON.stringify({ user_id: userId, marketing_opt_out: true, marketing_opt_out_at: at, updated_at: at }),
      })
    },
    async optedOutInboxes() {
      const ids = await optedOutIds()
      if (!ids.size) return new Set()
      const inboxes = new Set<string>()
      for (const user of await users()) if (ids.has(user.id) && user.email) inboxes.add(normalizeEmail(user.email))
      return inboxes
    },
    async userIdOf(email) {
      const wanted = normalizeEmail(email)
      return (await users()).find((user) => user.email && normalizeEmail(user.email) === wanted)?.id ?? null
    },
    async stats(campaign) {
      const rows = await rest<{ event: MailEvent; total: number; people: number }[]>(`email_campaign_stats?select=event,total,people&campaign=eq.${q(campaign)}`)
      const of = (event: MailEvent) => rows.find((row) => row.event === event)
      return {
        sent: of('sent')?.people ?? 0,
        opened: of('open')?.people ?? 0,
        clicked: of('click')?.people ?? 0,
        clicks: of('click')?.total ?? 0,
        unsubscribed: of('unsubscribe')?.people ?? 0,
      }
    },
  }
}

// ---- Handlers ----

const sendJson = (res: ServerResponse, status: number, body: unknown) => {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

const sendHtml = (res: ServerResponse, status: number, title: string, body: string) => {
  res.statusCode = status
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0f;color:#e8e8e8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;padding:16px;box-sizing:border-box}main{max-width:420px;text-align:center;background:#15151c;border:1px solid #26262f;border-radius:14px;padding:28px 24px}h1{font-size:22px;margin:0 0 12px;color:#fff}p{line-height:1.55;margin:0 0 18px}button{background:#e50914;color:#fff;border:0;border-radius:10px;padding:14px 26px;font-size:16px;font-weight:700;cursor:pointer}a{color:#ff4d57}</style></head><body><main>${body}</main></body></html>`)
}

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > 4096) return {}
    chunks.push(chunk as Buffer)
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export interface MailingOptions {
  store: MailStore | null
  isAdmin: boolean
  fetchImpl: typeof fetch
  now?: () => number
  pauseMs?: number
}

async function sendBatch(env: MailingEnv, fetchImpl: typeof fetch, emails: { to: string; mail: ReturnType<typeof xmasEmail> }[], idempotencyKey?: string) {
  const response = await fetchImpl('https://api.resend.com/emails/batch', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.resendKey}`,
      'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: JSON.stringify(
      emails.map(({ to, mail }) => ({
        from: env.resendFrom,
        to: [to],
        reply_to: REPLY_TO,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        headers: mail.headers,
      })),
    ),
  })
  if (response.ok) return null
  return ((await response.json().catch(() => null)) as { message?: string } | null)?.message ?? `Resend answered ${response.status}`
}

/** Handles the mailing actions; false for any other action. */
export async function handleMailing(env: MailingEnv, action: string, req: IncomingMessage, res: ServerResponse, options: MailingOptions): Promise<boolean> {
  const { store, fetchImpl } = options
  const clock = options.now ?? Date.now
  const url = new URL(req.url ?? '', 'http://localhost')

  if (action === 'mail') {
    const kind = url.searchParams.get('a')
    const campaign = (url.searchParams.get('c') ?? '').slice(0, 40)
    const userId = url.searchParams.get('u') ?? ''
    const valid = UUID.test(userId) && checkUser(env.secret, userId, url.searchParams.get('t') ?? '') && /^[a-z0-9-]+$/.test(campaign)
    if (valid && store && (kind === 'open' || kind === 'click')) await store.log([{ campaign, user_id: userId, event: kind }]).catch(() => {})
    if (kind === 'click') {
      res.statusCode = 302
      res.setHeader('Location', TELEGRAM_URL)
      res.setHeader('Cache-Control', 'no-store')
      res.end()
      return true
    }
    res.statusCode = 200
    res.setHeader('Content-Type', 'image/gif')
    res.setHeader('Cache-Control', 'no-store, max-age=0')
    res.end(GIF)
    return true
  }

  if (action === 'unsubscribe') {
    const userId = url.searchParams.get('u') ?? ''
    const token = url.searchParams.get('t') ?? ''
    if (!UUID.test(userId) || !checkUser(env.secret, userId, token)) {
      sendHtml(res, 400, 'Unsubscribe', `<h1>Link not recognised</h1><p>This unsubscribe link isn't valid. Reply to any NAIJA TR email and we'll take you off the list.</p>`)
      return true
    }
    if (req.method === 'POST') {
      if (!store) {
        sendHtml(res, 503, 'Unsubscribe', `<h1>Try again later</h1><p>We couldn't unsubscribe you just now. Please try again in a minute.</p>`)
        return true
      }
      try {
        await store.optOut(userId)
        await store.log([{ campaign: url.searchParams.get('c')?.slice(0, 40) || 'all', user_id: userId, event: 'unsubscribe' }]).catch(() => {})
      } catch {
        sendHtml(res, 503, 'Unsubscribe', `<h1>Try again later</h1><p>We couldn't unsubscribe you just now. Please try again in a minute.</p>`)
        return true
      }
      sendHtml(res, 200, 'Unsubscribed', `<h1>You're unsubscribed</h1><p>You won't get NAIJA TR offers by email any more. Your account and Premium aren't affected.</p><p><a href="${env.siteUrl}">Back to NAIJA TR</a></p>`)
      return true
    }
    // A button, not a GET that unsubscribes: link scanners open every link in an email.
    const formAction = `/api/referral/unsubscribe?u=${encodeURIComponent(userId)}&t=${encodeURIComponent(token)}`
    sendHtml(res, 200, 'Unsubscribe', `<h1>Unsubscribe from NAIJA TR emails?</h1><p>You'll stop getting offers and news by email. Your account stays as it is.</p><form method="post" action="${escapeHtml(formAction)}"><button type="submit">Unsubscribe</button></form>`)
    return true
  }

  if (action !== 'admin-xmas-email') return false
  if (!options.isAdmin) return sendJson(res, 401, { error: 'unauthorized' }), true
  if (!store) return sendJson(res, 503, { error: 'not-configured' }), true
  if (req.method !== 'GET' && req.method !== 'POST') return sendJson(res, 405, { error: 'method' }), true

  let recipients: Recipient[]
  let sent: Set<string>
  try {
    ;[recipients, sent] = await Promise.all([store.recipients(), store.sentTo(XMAS_CAMPAIGN)])
  } catch (error) {
    // Migration 008 not run: no marketing_opt_out column, no email_events.
    const needs = /marketing_opt_out|email_events|42703|42P01|PGRST/.test(String(error))
    return sendJson(res, 503, { error: needs ? 'needs-migration' : 'supabase' }), true
  }
  const pending = recipients.filter((r) => !sent.has(r.userId))

  if (req.method === 'GET') {
    const stats = await store.stats(XMAS_CAMPAIGN).catch(() => null)
    const sample = xmasEmail(env, '00000000-0000-0000-0000-000000000000')
    return (
      sendJson(res, 200, {
        recipients: recipients.length,
        alreadySent: recipients.length - pending.length,
        pending: pending.length,
        subject: XMAS_SUBJECT,
        preview: XMAS_PREVIEW,
        from: env.resendFrom,
        replyTo: REPLY_TO,
        html: sample.html,
        text: sample.text,
        stats,
      }),
      true
    )
  }

  if (!env.resendKey || !env.resendFrom) return sendJson(res, 503, { error: 'email isn’t set up (RESEND_API_KEY, RESEND_FROM)' }), true
  const body = await readJson(req)

  // One copy to one address (the dry run). Its links work, under its own campaign.
  if (typeof body.test === 'string') {
    const to = body.test.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to.length > 200) return sendJson(res, 400, { error: 'email' }), true
    const userId = (await store.userIdOf(to).catch(() => null)) ?? '00000000-0000-0000-0000-000000000000'
    const error = await sendBatch(env, fetchImpl, [{ to, mail: xmasEmail(env, userId, `${XMAS_CAMPAIGN}-test`) }]).catch(() => 'Resend couldn’t be reached')
    return sendJson(res, error ? 502 : 200, error ? { error } : { sent: 1, to, account: userId !== '00000000-0000-0000-0000-000000000000' }), true
  }

  // Everyone: the number the admin saw and confirmed, else shown again first.
  if (body.confirm !== recipients.length) return sendJson(res, 409, { error: 'count-changed', recipients: recipients.length, pending: pending.length }), true
  const started = clock()
  const pause = options.pauseMs ?? PAUSE_MS
  let sentNow = 0
  const errors: string[] = []
  for (let i = 0; i < pending.length; i += BATCH) {
    if (clock() - started > TIME_BUDGET_MS) break
    if (i > 0) await wait(pause)
    const batch = pending.slice(i, i + BATCH)
    // The same people in the same batch within 24 hours (a retry after a timeout) are sent once.
    const key = `${XMAS_CAMPAIGN}-${batch[0].userId}-${batch.length}`
    const error = await sendBatch(env, fetchImpl, batch.map((r) => ({ to: r.email, mail: xmasEmail(env, r.userId) })), key).catch(() => 'Resend couldn’t be reached')
    if (error) {
      errors.push(error)
      break
    }
    sentNow += batch.length
    await store.log(batch.map((r) => ({ campaign: XMAS_CAMPAIGN, user_id: r.userId, event: 'sent' as const }))).catch(() => errors.push('sent, but not logged'))
  }
  const remaining = pending.length - sentNow
  return sendJson(res, errors.length ? 502 : 200, { recipients: recipients.length, sent: sentNow, remaining, errors }), true
}

export function readMailingEnv(env: Record<string, string | undefined>): MailingEnv {
  const serviceKey = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()
  return {
    url: (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, ''),
    serviceKey,
    adminPassword: env.ADMIN_PASSWORD ?? '',
    siteUrl: (env.SITE_URL || 'https://www.naijatr.com').replace(/\/+$/, ''),
    resendKey: (env.RESEND_API_KEY ?? '').trim(),
    resendFrom: (env.RESEND_FROM ?? '').trim(),
    secret: (env.MAIL_SECRET ?? '').trim() || serviceKey,
  }
}
