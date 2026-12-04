import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { checkUser, handleMailing, signUser, xmasEmail, XMAS_CAMPAIGN, type MailEvent, type MailStore, type MailingEnv, type Recipient } from './mailing'

const env: MailingEnv = {
  url: 'https://x.supabase.co',
  serviceKey: 'service',
  adminPassword: 'pw',
  siteUrl: 'https://www.naijatr.com',
  resendKey: 're_test',
  resendFrom: 'NAIJA TR <hello@naijatr.com>',
  secret: 'secret',
}

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function fakeMail(count: number) {
  const people: Recipient[] = Array.from({ length: count }, (_, i) => ({ userId: id(i + 1), email: `user${i + 1}@gmail.com` }))
  const events: { campaign: string; user_id: string | null; event: MailEvent }[] = []
  const optedOut = new Set<string>()
  const store: MailStore = {
    async recipients() {
      return people.filter((p) => !optedOut.has(p.userId))
    },
    async sentTo(campaign) {
      return new Set(events.filter((e) => e.campaign === campaign && e.event === 'sent').map((e) => e.user_id!))
    },
    async log(rows) {
      events.push(...rows)
    },
    async optOut(userId) {
      optedOut.add(userId)
    },
    async optedOutInboxes() {
      return new Set()
    },
    async userIdOf(email) {
      return people.find((p) => p.email === email)?.userId ?? null
    },
    async stats(campaign) {
      const of = (event: MailEvent) => events.filter((e) => e.campaign === campaign && e.event === event)
      return { sent: of('sent').length, opened: new Set(of('open').map((e) => e.user_id)).size, clicked: new Set(of('click').map((e) => e.user_id)).size, clicks: of('click').length, unsubscribed: of('unsubscribe').length }
    },
  }
  return { store, events, optedOut }
}

async function call(store: MailStore | null, action: string, init: { method?: string; body?: unknown; query?: string; admin?: boolean; fetchImpl?: typeof fetch } = {}) {
  const req = Readable.from(init.body === undefined ? [] : [Buffer.from(JSON.stringify(init.body))]) as unknown as IncomingMessage
  req.method = init.method ?? (init.body === undefined ? 'GET' : 'POST')
  req.url = `/api/referral/${action}${init.query ?? ''}`
  req.headers = {}
  const out = { status: 0, body: '' as string | Buffer, headers: {} as Record<string, string> }
  const res = {
    statusCode: 200,
    setHeader(name: string, value: string) {
      out.headers[name.toLowerCase()] = value
    },
    end(body?: string | Buffer) {
      out.status = this.statusCode
      out.body = body ?? ''
    },
  } as unknown as ServerResponse
  const fetchImpl = init.fetchImpl ?? (vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch)
  const handled = await handleMailing(env, action, req, res, { store, isAdmin: init.admin ?? true, fetchImpl, pauseMs: 0 })
  return { handled, ...out, json: () => JSON.parse(String(out.body)) as Record<string, unknown> }
}

describe('the Christmas email', () => {
  it('has the subject, preview, signed links, the Telegram button and an unsubscribe link', () => {
    const mail = xmasEmail(env, id(1))
    expect(mail.subject).toBe('🎄 Too many ads? Get NAIJA TR Premium for just ₦2,000 this Christmas')
    expect(mail.html).toContain('Christmas discount: ₦2,500 → ₦2,000 for 1 month ad-free 👑')
    expect(mail.html).toContain('Get Premium for ₦2,000 →')
    expect(mail.html).toContain(`/api/referral/mail?a=click&amp;c=${XMAS_CAMPAIGN}`.replace('&amp;', '&'))
    expect(mail.html).toContain(`u=${id(1)}&t=${signUser('secret', id(1))}`)
    expect(mail.text).toContain('Avengers: Doomsday')
    expect(mail.text).toContain('Unsubscribe: https://www.naijatr.com/api/referral/unsubscribe?u=')
    expect(mail.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
  })

  it('checks link signatures', () => {
    expect(checkUser('secret', id(1), signUser('secret', id(1)))).toBe(true)
    expect(checkUser('secret', id(2), signUser('secret', id(1)))).toBe(false)
    expect(checkUser('', id(1), signUser('', id(1)))).toBe(false)
  })
})

describe('admin-xmas-email', () => {
  it('needs the admin password', async () => {
    expect((await call(fakeMail(1).store, 'admin-xmas-email', { admin: false })).status).toBe(401)
  })

  it('shows the count first, and sends a test to one address only', async () => {
    const { store, events } = fakeMail(3)
    const info = (await call(store, 'admin-xmas-email')).json()
    expect(info).toMatchObject({ recipients: 3, pending: 3, alreadySent: 0 })
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch
    const test = await call(store, 'admin-xmas-email', { body: { test: 'brunoeneh234@gmail.com' }, fetchImpl })
    expect(test.status).toBe(200)
    const [, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    const sent = JSON.parse(init.body)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: ['brunoeneh234@gmail.com'], from: env.resendFrom, reply_to: 'hello@naijatr.com' })
    // A test isn't a send: everyone is still pending.
    expect(events.filter((e) => e.event === 'sent')).toHaveLength(0)
  })

  it('sends only with the confirmed count, 100 per batch, once per person', async () => {
    const { store, events } = fakeMail(250)
    expect((await call(store, 'admin-xmas-email', { body: { confirm: 249 } })).status).toBe(409)
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch
    const first = await call(store, 'admin-xmas-email', { body: { confirm: 250 }, fetchImpl })
    expect(first.json()).toMatchObject({ sent: 250, remaining: 0 })
    const batches = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([, init]) => JSON.parse(init.body).length)
    expect(batches).toEqual([100, 100, 50])
    expect(events.filter((e) => e.event === 'sent')).toHaveLength(250)
    // Again: nobody gets it twice.
    const again = await call(store, 'admin-xmas-email', { body: { confirm: 250 }, fetchImpl })
    expect(again.json()).toMatchObject({ sent: 0, remaining: 0 })
  })

  it('stops at a Resend error and carries on from there next time', async () => {
    const { store } = fakeMail(150)
    let calls = 0
    const failing = vi.fn(async () => (++calls === 2 ? new Response('{"message":"rate limited"}', { status: 429 }) : new Response('{}'))) as unknown as typeof fetch
    const first = await call(store, 'admin-xmas-email', { body: { confirm: 150 }, fetchImpl: failing })
    expect(first.status).toBe(502)
    expect(first.json()).toMatchObject({ sent: 100, remaining: 50, errors: ['rate limited'] })
    const second = await call(store, 'admin-xmas-email', { body: { confirm: 150 } })
    expect(second.json()).toMatchObject({ sent: 50, remaining: 0 })
  })
})

describe('tracking and unsubscribe', () => {
  it('logs an open and a Telegram tap with a valid signature only', async () => {
    const { store, events } = fakeMail(1)
    const q = `&c=${XMAS_CAMPAIGN}&u=${id(1)}&t=${signUser('secret', id(1))}`
    const open = await call(store, 'mail', { query: `?a=open${q}` })
    expect(open.headers['content-type']).toBe('image/gif')
    const click = await call(store, 'mail', { query: `?a=click${q}` })
    expect(click.status).toBe(302)
    expect(click.headers.location).toBe('https://t.me/Dfw_Brun0')
    await call(store, 'mail', { query: `?a=click&c=${XMAS_CAMPAIGN}&u=${id(1)}&t=forged` })
    expect(events.map((e) => e.event)).toEqual(['open', 'click'])
  })

  it('asks first on GET, unsubscribes on POST, and they get no more', async () => {
    const { store, optedOut } = fakeMail(2)
    const q = `?u=${id(1)}&t=${signUser('secret', id(1))}`
    const page = await call(store, 'unsubscribe', { query: q })
    expect(String(page.body)).toContain('<form method="post"')
    expect(optedOut.size).toBe(0)
    const done = await call(store, 'unsubscribe', { method: 'POST', query: q })
    expect(String(done.body)).toContain("You're unsubscribed")
    expect(optedOut.has(id(1))).toBe(true)
    expect((await call(store, 'admin-xmas-email')).json()).toMatchObject({ recipients: 1 })
    const forged = await call(store, 'unsubscribe', { method: 'POST', query: `?u=${id(2)}&t=${signUser('secret', id(1))}` })
    expect(forged.status).toBe(400)
    expect(optedOut.has(id(2))).toBe(false)
  })
})
