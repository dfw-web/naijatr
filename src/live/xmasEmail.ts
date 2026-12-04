/**
 * /admin/live → 🎄 Christmas promo email (server/referral/mailing.ts), through
 * /api/referral/admin-xmas-email. "Load" shows the email, how many get it and
 * its numbers; "Send a test" sends one copy; "Send to N" (after a confirm)
 * sends to everyone not sent yet, calling again until nobody is left.
 */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

interface Info {
  recipients: number
  alreadySent: number
  pending: number
  subject: string
  preview: string
  from: string
  replyTo: string
  html: string
  stats: { sent: number; opened: number; clicked: number; clicks: number; unsubscribed: number } | null
}

interface Answer {
  recipients?: number
  pending?: number
  sent?: number
  remaining?: number
  errors?: string[]
  error?: string
  to?: string
}

const ENDPOINT = '/api/referral/admin-xmas-email'

async function call<T>(password: string, body?: unknown): Promise<{ status: number; data: T | null }> {
  const response = await fetch(ENDPOINT, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${password}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  }).catch(() => null)
  return { status: response?.status ?? 0, data: response ? ((await response.json().catch(() => null)) as T | null) : null }
}

function say(text: string, ok?: boolean) {
  const result = $('xe-result')
  result.textContent = text
  result.className = ok === undefined ? '' : ok ? 'ok' : 'bad'
  result.hidden = false
}

const n = (value: number) => value.toLocaleString()

export function initXmasEmail(password: () => string) {
  const open = $<HTMLButtonElement>('xe-open')
  const panel = $('xe-panel')
  const send = $<HTMLButtonElement>('xe-send')
  const test = $<HTMLButtonElement>('xe-test')
  const cancel = $<HTMLButtonElement>('xe-cancel')
  let recipients = 0

  const show = (info: Info) => {
    recipients = info.recipients
    const s = info.stats
    $('xe-sent').textContent = s ? n(s.sent) : '–'
    $('xe-opened').textContent = s ? n(s.opened) : '–'
    $('xe-clicked').textContent = s ? `${n(s.clicked)}${s.clicks > s.clicked ? ` (${n(s.clicks)} taps)` : ''}` : '–'
    $('xe-unsub').textContent = s ? n(s.unsubscribed) : '–'
    $('xe-subject').textContent = info.subject
    $('xe-meta').textContent = `Preview: ${info.preview} · From ${info.from}, reply-to ${info.replyTo} · ${n(info.recipients)} recipients, ${n(info.alreadySent)} already sent`
    $<HTMLIFrameElement>('xe-frame').srcdoc = info.html
    send.textContent = info.pending === 0 ? 'Everyone has it' : `Send to ${n(info.pending)} account${info.pending === 1 ? '' : 's'}`
    send.disabled = info.pending === 0
  }

  const load = async () => {
    const { status, data } = await call<Info & { error?: string }>(password())
    if (status !== 200 || !data) {
      say(
        data?.error === 'needs-migration'
          ? 'Run supabase/migrations/008_marketing_email.sql in Supabase → SQL Editor first.'
          : data?.error === 'unauthorized'
            ? 'Wrong password.'
            : 'Couldn’t load the email. Try again.',
        false,
      )
      return false
    }
    show(data)
    return true
  }

  open.addEventListener('click', async () => {
    open.disabled = true
    const ok = await load()
    open.disabled = false
    if (!ok) return
    $('xe-result').hidden = true
    panel.hidden = false
    open.hidden = true
  })

  cancel.addEventListener('click', () => {
    panel.hidden = true
    open.hidden = false
  })

  test.addEventListener('click', async () => {
    const to = $<HTMLInputElement>('xe-test-to').value.trim()
    if (!to) return
    test.disabled = true
    say(`Sending a test to ${to}…`)
    const { status, data } = await call<Answer>(password(), { test: to })
    test.disabled = false
    say(status === 200 ? `✅ Test sent to ${to}.` : `Couldn’t send the test: ${data?.error ?? 'try again'}.`, status === 200)
  })

  send.addEventListener('click', async () => {
    if (!window.confirm(`Send the Christmas email to ${send.textContent?.replace(/^Send to /, '')}? This can't be undone.`)) return
    send.disabled = true
    cancel.disabled = true
    test.disabled = true
    let total = 0
    try {
      // Each call sends for up to ~40 s; carry on while it gets through.
      for (;;) {
        const { status, data } = await call<Answer>(password(), { confirm: recipients })
        if (data?.error === 'count-changed') {
          // A sign-up (or an unsubscribe) meanwhile: carry on with the new number.
          recipients = data.recipients ?? recipients
          continue
        }
        if (!data || (status !== 200 && status !== 502)) {
          say(`Stopped after ${n(total)}: ${data?.error ?? 'no answer'}. Sending again carries on where it stopped.`, false)
          break
        }
        total += data.sent ?? 0
        if (data.errors?.length) {
          say(`Stopped after ${n(total)}: Resend said ${data.errors.join('; ')}. Sending again carries on where it stopped.`, false)
          break
        }
        if (!data.remaining) {
          say(`✅ Sent to ${n(total)} account${total === 1 ? '' : 's'}.`, true)
          break
        }
        say(`Sending… ${n(total)} sent, ${n(data.remaining)} to go. Keep this page open.`)
      }
    } finally {
      cancel.disabled = false
      test.disabled = false
      await load()
    }
  })
}
