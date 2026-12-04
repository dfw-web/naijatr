/**
 * /admin/live (admin/live/index.html): who's on the site right now, from the
 * live viewer counter (server/live/handlers.ts), and the Live Stream API's
 * usage, cached streams and last calls (/api/football/admin-streams). The password is checked by
 * /api/live/count and kept for this browser tab only (sessionStorage).
 * Refreshes every 30 seconds while the tab is visible. Also "Give ad-free"
 * (./adFree.ts): paid ad-free given by hand, with its log and totals.
 */

import { initAdFree, loadAdFree } from './adFree'
import { AD_LEVEL, AD_RULES, MULTITAG, MULTITAG_2 } from '../config/ads'
import { initPromoEmail } from './promoEmail'
import { initXmasEmail } from './xmasEmail'
import { initDramasSwitch, loadDramasSwitch } from './dramasSwitch'
import { initSeasonalSim, loadSeasonalSim } from './seasonalSim'

export const REFRESH_MS = 30_000
const PASSWORD_KEY = 'naijatr.admin.password'

type AdEvent =
  | 'card' | 'play' | 'football' | 'search' | 'list' | 'episode' | 'server' | 'cooldown' | 'cap' | 'upsell'
  | 'multitag-302667' | 'multitag-302667-blocked' | 'multitag-306795' | 'multitag-306795-blocked'
  | 'welcome-shown' | 'welcome-signup' | 'welcome-login' | 'welcome-close'
  | 'tour-shown' | 'tour-done' | 'tour-skip' | 'tour-replay' | 'tour-signup'
  | 'explore-movies' | 'explore-series' | 'explore-dramas' | 'explore-football' | 'explore-anime' | 'explore-kdrama' | 'explore-nollywood'
  | 'nexloft-shown' | 'nexloft-close' | 'nexloft-talk-footer' | 'nexloft-talk-spotlight' | 'nexloft-site-footer' | 'nexloft-email'
  | 'referral-popup-shown' | 'referral-popup-learn' | 'referral-popup-never' | 'referral-popup-close'

type PlayerEvent = 'load' | 'nostart' | 'fallback' | 'limited'
type PlayerCounts = Record<'nextstream' | 'embedmaster', Record<PlayerEvent, number>> & { calls: number }

interface KeyStatus {
  issued: string | null
  expiresAt: number | null
  okAt: number | null
  rejectedAt: number | null
}

type ProblemKind = 'slow' | 'stall'
interface ProblemCounts {
  totals: Record<ProblemKind, number>
  breakdown: Record<string, number>
  titles: { item: string; slow: number; stall: number }[]
  recent: { at: number; kind: ProblemKind; item: string; ep: string | null; server: string; source: string | null; device: string }[]
}

interface LiveCount {
  watching: number
  browsing: number
  top: { item: string; viewers: number }[]
  /** Today's direct-link ads (server/live/handlers.ts). */
  ads?: Record<AdEvent, number>
  /** When the second Multitag (zone 306795) first loaded (ms). */
  adTestStartedAt?: number | null
  /** Today's player stats per server, and our CodeSpecter key (server/live/handlers.ts). */
  players?: PlayerCounts
  key?: KeyStatus
  /** Today's slow starts and stalls (server/live/handlers.ts). */
  problems?: ProblemCounts
}

/** Warn this many days before the CodeSpecter key's 30 days are up. */
export const KEY_WARN_DAYS = 5
const DAY_MS = 24 * 60 * 60_000

const AD_ROWS: { event: AdEvent; label: string }[] = [
  { event: 'card', label: 'Opened: title card' },
  { event: 'play', label: 'Opened: Play' },
  { event: 'football', label: 'Opened: football Watch' },
  { event: 'search', label: 'Opened: search' },
  { event: 'list', label: 'Opened: Continue Watching / My List' },
  { event: 'episode', label: 'Opened: season or episode picked' },
  { event: 'server', label: 'Opened: server picked' },
  { event: 'cooldown', label: `Held back: ${AD_RULES.cooldownMs / 1000}-second cooldown` },
  { event: 'cap', label: `Held back: daily cap (${AD_RULES.dailyCap})` },
  { event: 'upsell', label: '"Too many ads?" banner shown' },
]

/** The triggers that open the ad (the rest are held back or banners). */
const OPENED: AdEvent[] = ['card', 'play', 'football', 'search', 'list', 'episode', 'server']

/** The Monetag Multitags: page loads with each zone's script, and loads blocked (ad blockers). */
const TAG_ROWS: { event: AdEvent; label: string }[] = [
  { event: 'multitag-302667', label: `Multitag zone ${MULTITAG.zone}: loaded` },
  { event: 'multitag-302667-blocked', label: `Multitag zone ${MULTITAG.zone}: blocked` },
  { event: 'multitag-306795', label: `Multitag zone ${MULTITAG_2.zone} (test): loaded` },
  { event: 'multitag-306795-blocked', label: `Multitag zone ${MULTITAG_2.zone} (test): blocked` },
]

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

/** Names for "movie:550", "tv:1399", "match:123", looked up once each. */
const names = new Map<string, Promise<string>>()

async function lookUpName(item: string): Promise<string> {
  const [kind, id] = item.split(':')
  try {
    if (kind === 'match') {
      const response = await fetch(`/api/football/match?id=${id}`)
      const body = (await response.json()) as { data?: { teams?: { home?: { name?: string }; away?: { name?: string } } } }
      const teams = body.data?.teams
      if (teams?.home?.name && teams.away?.name) return `⚽ ${teams.home.name} vs ${teams.away.name}`
    } else {
      const response = await fetch(`/api/tmdb/${kind === 'tv' ? 'tv' : 'movie'}/${id}?language=en-US`)
      const body = (await response.json()) as { title?: string; name?: string }
      const title = body.title ?? body.name
      if (title) return `${kind === 'tv' ? '📺' : '🎬'} ${title}`
    }
  } catch {
    // Shown by its id instead.
  }
  return item
}

export function nameOf(item: string): Promise<string> {
  let name = names.get(item)
  if (!name) {
    name = lookUpName(item)
    names.set(item, name)
  }
  return name
}

const readPassword = () => {
  try {
    return sessionStorage.getItem(PASSWORD_KEY) ?? ''
  } catch {
    return ''
  }
}

const savePassword = (value: string) => {
  try {
    if (value) sessionStorage.setItem(PASSWORD_KEY, value)
    else sessionStorage.removeItem(PASSWORD_KEY)
  } catch {
    // Asked again on reload.
  }
}

let password = ''
let timer: number | undefined

function showLogin(message?: string) {
  window.clearInterval(timer)
  $('stats').hidden = true
  $('login').hidden = false
  const error = $('login-error')
  error.hidden = !message
  error.textContent = message ?? ''
  $<HTMLInputElement>('password').focus()
}

async function render(count: LiveCount) {
  $('watching').textContent = String(count.watching)
  $('browsing').textContent = String(count.browsing)
  const rows = await Promise.all(
    count.top.map(async ({ item, viewers }) => {
      const li = document.createElement('li')
      const name = document.createElement('span')
      name.textContent = await nameOf(item)
      const number = document.createElement('span')
      number.textContent = `${viewers} watching`
      li.append(name, number)
      return li
    }),
  )
  $('top').replaceChildren(...rows)
  renderAds(count.ads)
  renderWelcome(count.ads)
  renderTour(count.ads)
  renderTags(count.ads, count.adTestStartedAt ?? null)
  renderServers(count.players, count.key)
  await renderProblems(count.problems)
  $('empty').hidden = rows.length > 0
  $('updated').textContent = `Updated ${new Date().toLocaleTimeString()} · refreshes every 30 seconds`
}

function renderAds(ads: LiveCount['ads']) {
  const n = (event: AdEvent) => ads?.[event] ?? 0
  $('ads-opened').textContent = ads ? String(OPENED.reduce((sum, event) => sum + n(event), 0)) : '–'
  $('ad-level').textContent = `Ad level changed at ${new Date(AD_LEVEL.changedAt).toLocaleString()}: ${AD_LEVEL.summary}.`
  $('ads-held').textContent = ads ? String(n('cooldown') + n('cap')) : '–'
  $('ads').replaceChildren(
    ...AD_ROWS.map(({ event, label }) => {
      const li = document.createElement('li')
      const name = document.createElement('span')
      name.textContent = label
      const number = document.createElement('span')
      number.textContent = String(n(event))
      li.append(name, number)
      return li
    }),
  )
}

const SERVER_ROWS = [
  { id: 'nextstream', label: 'Server 1 (CodeSpecter)' },
  { id: 'embedmaster', label: 'Server 2 (EmbedMaster)' },
] as const

function renderServers(players: PlayerCounts | undefined, key: KeyStatus | undefined) {
  const total = (event: PlayerEvent) => (players ? players.nextstream[event] + players.embedmaster[event] : null)
  $('player-opens').textContent = players ? String(total('load')) : '–'
  $('servers').replaceChildren(
    ...SERVER_ROWS.map(({ id, label }) => {
      const c = players?.[id]
      const li = document.createElement('li')
      const name = document.createElement('span')
      name.textContent = label
      const numbers = document.createElement('span')
      numbers.textContent = c
        ? `${c.load} opens` +
          (id === 'nextstream' && players ? ` · ${players.calls} key calls` : '')
        : '–'
      li.append(name, numbers)
      return li
    }),
  )
  const warning = keyWarning(key, Date.now())
  $('key-warning').hidden = !warning
  $('key-warning').textContent = warning ?? ''
  $('key-note').textContent = key?.expiresAt
    ? `Server 1 key expires on ${new Date(key.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })} (issued ${key.issued}, 30 days).`
    : 'Set NEXTSTREAM_KEY_ISSUED=YYYY-MM-DD (the day the CodeSpecter key was issued) on Vercel to get an expiry warning.'
}

const SERVER_NAMES: Record<string, string> = { nextstream: 'Server 1', embedmaster: 'Server 2' }
const DEVICE_NAMES: Record<string, string> = {
  iphone: 'iPhone',
  ipad: 'iPad',
  android: 'Android phone',
  'android-tablet': 'Android tablet',
  desktop: 'Desktop',
  tv: 'TV',
}

/** "Server 2 4 · iPhone 3 · MovieJoy 2", most first, for one kind. */
export function problemBreakdown(breakdown: Record<string, number>, kind: ProblemKind): string {
  const parts = Object.entries(breakdown)
    .filter(([field, n]) => field.startsWith(`${kind}:`) && n > 0)
    .map(([field, n]) => {
      const [, group, value] = field.split(':')
      const name = group === 'server' ? (SERVER_NAMES[value] ?? value) : group === 'device' ? (DEVICE_NAMES[value] ?? value) : value
      return { name, n, order: group === 'server' ? 0 : group === 'device' ? 1 : 2 }
    })
    .sort((a, b) => a.order - b.order || b.n - a.n)
  return parts.map(({ name, n }) => `${name} ${n}`).join(' · ')
}

async function renderProblems(problems: ProblemCounts | undefined) {
  $('pp-slow').textContent = problems ? String(problems.totals.slow) : '–'
  $('pp-stall').textContent = problems ? String(problems.totals.stall) : '–'
  const slow = problems ? problemBreakdown(problems.breakdown, 'slow') : ''
  const stall = problems ? problemBreakdown(problems.breakdown, 'stall') : ''
  $('pp-breakdown').textContent = [slow && `Slow: ${slow}`, stall && `Stalls: ${stall}`].filter(Boolean).join('. ')
  const titles = await Promise.all(
    (problems?.titles ?? []).map(async ({ item, slow: s, stall: st }) => {
      const li = document.createElement('li')
      const name = document.createElement('span')
      name.textContent = await nameOf(item)
      const numbers = document.createElement('span')
      numbers.textContent = [s && `${s} slow`, st && `${st} stalled`].filter(Boolean).join(' · ')
      li.append(name, numbers)
      return li
    }),
  )
  $('pp-titles').replaceChildren(...titles)
  $('pp-titles-empty').hidden = titles.length > 0
  const recent = await Promise.all(
    (problems?.recent ?? []).slice(0, 15).map(async (p) => {
      const li = document.createElement('li')
      const name = document.createElement('span')
      name.textContent = `${p.kind === 'slow' ? '🐢 Slow' : '⏸ Stall'}: ${await nameOf(p.item)}${p.ep ? ` ${p.ep.toUpperCase()}` : ''}`
      const detail = document.createElement('span')
      detail.textContent = [
        SERVER_NAMES[p.server] ?? p.server,
        p.source,
        DEVICE_NAMES[p.device] ?? p.device,
        new Date(p.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      ]
        .filter(Boolean)
        .join(' · ')
      li.append(name, detail)
      return li
    }),
  )
  $('pp-recent').replaceChildren(...recent)
}

/** The CodeSpecter key: refused by NextStream, expired, or due to expire within KEY_WARN_DAYS; else null. */
export function keyWarning(key: KeyStatus | undefined, now: number): string | null {
  if (!key) return null
  if (key.rejectedAt && (!key.okAt || key.rejectedAt > key.okAt)) {
    return `⚠️ CodeSpecter refused our API key at ${new Date(key.rejectedAt).toLocaleString()}. Server 1 is down: get a new key at api.codespecters.com/api, put it in NEXTSTREAM_API_KEY and redeploy.`
  }
  if (key.expiresAt === null) return null
  const days = Math.ceil((key.expiresAt - now) / DAY_MS)
  if (days <= 0) return '⚠️ The CodeSpecter key has passed its 30 days. Get a new key, update NEXTSTREAM_API_KEY and NEXTSTREAM_KEY_ISSUED, and redeploy.'
  if (days <= KEY_WARN_DAYS) {
    return `⚠️ The CodeSpecter key expires in ${days} day${days === 1 ? '' : 's'} (${new Date(key.expiresAt).toLocaleDateString()}). Get a new key, update NEXTSTREAM_API_KEY and NEXTSTREAM_KEY_ISSUED, and redeploy.`
  }
  return null
}

function renderTags(ads: LiveCount['ads'], startedAt: number | null) {
  $('tags').replaceChildren(
    ...TAG_ROWS.map(({ event, label }) => {
      const li = document.createElement('li')
      const name = document.createElement('span')
      name.textContent = label
      const number = document.createElement('span')
      number.textContent = ads ? String(ads[event] ?? 0) : '–'
      li.append(name, number)
      return li
    }),
  )
  $('ad-test').textContent =
    (startedAt ? `Ad test (zone ${MULTITAG_2.zone}) started at ${new Date(startedAt).toLocaleString()}.` : `Ad test (zone ${MULTITAG_2.zone}): not loaded anywhere yet.`) +
    (MULTITAG_2.enabled ? '' : ' Switched off in this build (MULTITAG_2_ENABLED=false).')
}

interface StreamRow {
  key: string
  matchId: number | null
  home: string
  away: string
  league: string
  score: string | null
  servers: number
  viewers: number | null
}

interface StreamCall {
  at: number
  ok: boolean
  status: number
  requests: number
  matches: number
  ms: number
  remaining: number | null
  why: string
}

interface StreamsInfo {
  usage: { limit: number; used: number; at: number } | null
  stopped: boolean
  fetchedAt: number | null
  expiresAt: number | null
  streams: StreamRow[]
  calls: StreamCall[]
}

const time = (ms: number) => new Date(ms).toLocaleTimeString()

function cell(text: string, className?: string) {
  const span = document.createElement('span')
  span.textContent = text
  if (className) span.className = className
  return span
}

/** "Refresh stream": asks the Live Stream API again now (at most once per match every 10 minutes). */
async function refreshStream(row: StreamRow, button: HTMLButtonElement) {
  button.disabled = true
  button.textContent = 'Refreshing…'
  try {
    const response = await fetch(`/api/football/admin-refresh?match=${encodeURIComponent(row.key)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${password}` },
    })
    if (response.status === 429) {
      const { retryInMs } = (await response.json().catch(() => ({}))) as { retryInMs?: number }
      button.textContent = `Again in ${Math.ceil((retryInMs ?? 0) / 60_000)} min`
      return
    }
    button.textContent = response.ok ? 'Refreshed' : 'Failed'
    if (response.ok) await loadStreams()
  } catch {
    button.textContent = 'Failed'
  }
}

function renderStreams(info: StreamsInfo) {
  const usage = info.usage
  $('sl-usage').textContent = usage ? `${usage.used.toLocaleString()}/${usage.limit.toLocaleString()}` : '–'
  $('sl-usage-note').textContent = usage
    ? `used${info.stopped ? ' · stopped at 95%, serving cached streams' : ''} · as of ${time(usage.at)}`
    : 'requests used (no calls yet)'
  $('sl-list-note').textContent = info.fetchedAt
    ? `Live list fetched at ${time(info.fetchedAt)}, refreshed after ${time(info.expiresAt ?? info.fetchedAt)} when someone is watching.`
    : 'The live list has not been fetched yet.'

  const rows = info.streams.map((row) => {
    const li = document.createElement('li')
    li.className = 'stream'
    const name = cell(`${row.matchId ? '⚽' : '·'} ${row.home} vs ${row.away}${row.score ? ` (${row.score})` : ''}`)
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = 'Refresh stream'
    button.addEventListener('click', () => void refreshStream(row, button))
    const viewers = row.viewers === null ? '' : ` · ${row.viewers} watching`
    const shown = row.matchId ? 'on the site' : 'not on the site (no stream yet)'
    li.append(name, button, cell(`${row.league} · ${row.servers} server${row.servers === 1 ? '' : 's'}${viewers} · ${shown}`, 'meta'))
    return li
  })
  $('sl-streams').replaceChildren(...rows)
  $('sl-empty').hidden = rows.length > 0

  const calls = info.calls.map((call) => {
    const li = document.createElement('li')
    const what = call.ok ? `${call.matches} live match${call.matches === 1 ? '' : 'es'}` : `failed (HTTP ${call.status || 'none'})`
    li.append(
      cell(`${time(call.at)} · ${call.why} · ${what}`),
      cell(`${call.requests} req · ${call.ms} ms${call.remaining === null ? '' : ` · ${call.remaining.toLocaleString()} left`}`),
    )
    return li
  })
  $('sl-calls').replaceChildren(...calls)
  $('sl-calls-empty').hidden = calls.length > 0
}

/** The Live Stream API panel. Its failures only show in the panel. */
async function loadStreams() {
  const error = $('sl-error')
  try {
    const response = await fetch('/api/football/admin-streams', { headers: { Authorization: `Bearer ${password}` }, cache: 'no-store' })
    if (!response.ok) throw new Error(String(response.status))
    renderStreams((await response.json()) as StreamsInfo)
    error.hidden = true
  } catch {
    error.textContent = "Couldn't load the Live Stream API panel. Trying again shortly."
    error.hidden = false
  }
}

interface RequestedTitle {
  item: string
  count: number
  title: string
  ep: string | null
  last: number | null
  availableAt: number | null
  seenPlaying: number
  foundBy: 'viewers' | 'nextstream' | null
}

/** "Most requested" (/api/live/requests): titles viewers found on no server. */
export async function loadRequests() {
  const summary = $('rq-summary')
  try {
    const response = await fetch('/api/live/requests', { headers: { Authorization: `Bearer ${password}` }, cache: 'no-store' })
    if (!response.ok) {
      summary.textContent = 'Couldn’t load the requests.'
      return
    }
    const body = (await response.json()) as { titles: RequestedTitle[]; total: number }
    summary.textContent = body.total ? `${body.total} title${body.total === 1 ? '' : 's'} requested in all.` : ''
    const rows = await Promise.all(
      body.titles.map(async (t) => {
        const li = document.createElement('li')
        const name = document.createElement('span')
        const looked = await nameOf(t.item)
        name.textContent = `${looked === t.item && t.title ? t.title : looked}${t.ep ? ` ${t.ep.toUpperCase()}` : ''}`
        const detail = document.createElement('span')
        detail.textContent = [
          `${t.count} request${t.count === 1 ? '' : 's'}`,
          t.availableAt
            ? `✅ playing since ${new Date(t.availableAt).toLocaleDateString()}${t.foundBy === 'viewers' ? ' (seen by viewers)' : ''}`
            : '⏳ not on a server yet',
          !t.availableAt && t.seenPlaying ? `seen playing on ${t.seenPlaying} network${t.seenPlaying === 1 ? '' : 's'}` : null,
        ]
          .filter(Boolean)
          .join(' · ')
        li.append(name, detail)
        return li
      }),
    )
    $('rq-titles').replaceChildren(...rows)
    $('rq-empty').hidden = rows.length > 0
  } catch {
    summary.textContent = 'Couldn’t load the requests.'
  }
}

/** "Check requested titles now": the daily check, run by hand. */
async function checkRequestsNow() {
  const button = $<HTMLButtonElement>('rq-check')
  const result = $('rq-check-result')
  button.disabled = true
  result.textContent = 'Checking…'
  try {
    const response = await fetch('/api/live/requests-check', { method: 'POST', headers: { Authorization: `Bearer ${password}` } })
    const body = (await response.json().catch(() => null)) as {
      checked?: number
      nowPlaying?: { title: string; via: string }[]
      stillMissing?: number
      unknown?: number
      error?: string
    } | null
    if (!response.ok || !body) result.textContent = 'Couldn’t run the check.'
    else if (body.error) result.textContent = body.error
    else {
      const playing = body.nowPlaying ?? []
      result.textContent = [
        `Checked ${body.checked ?? 0}.`,
        playing.length ? `Now playing: ${playing.map((p) => p.title).join(', ')}.` : 'None playing yet.',
        body.unknown ? `${body.unknown} couldn’t be checked.` : null,
      ]
        .filter(Boolean)
        .join(' ')
      await loadRequests()
    }
  } catch {
    result.textContent = 'Couldn’t run the check.'
  }
  button.disabled = false
}

/** Loads the numbers; false when the password was refused. */
export async function refresh(): Promise<boolean> {
  const error = $('stats-error')
  try {
    const response = await fetch('/api/live/count', { headers: { Authorization: `Bearer ${password}` }, cache: 'no-store' })
    if (response.status === 401) {
      savePassword('')
      showLogin('Wrong password.')
      return false
    }
    if (!response.ok) {
      const { error: reason } = (await response.json().catch(() => ({}))) as { error?: string }
      error.textContent =
        reason === 'not-configured'
          ? 'ADMIN_PASSWORD is not set on the server.'
          : reason === 'no-store'
            ? 'The Upstash Redis store is not connected yet.'
            : "Couldn't load the numbers. Trying again shortly."
      error.hidden = false
      return true
    }
    error.hidden = true
    await Promise.all([render((await response.json()) as LiveCount), loadStreams(), loadAccounts(), loadPremium(), loadSubtitles(), loadRequests()])
  } catch {
    error.textContent = "Couldn't load the numbers. Trying again shortly."
    error.hidden = false
  }
  return true
}

const PROMO_STATES = { upcoming: '⏳ Upcoming', active: '🟢 Active', ended: '⏹ Ended' } as const
const lagosTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })

/** The Free Ad-Free Week: its state (by the server's clock), sign-ups since it started and today's. */
function renderPromo(promo: { state: keyof typeof PROMO_STATES; start: string; end: string; signups: number } | null, today: number) {
  if (!promo) {
    $('promo-state').textContent = 'Off'
    $('promo-when').textContent = 'no PROMO_START / PROMO_END set'
    $('promo-signups').textContent = '–'
    $('promo-today').textContent = '–'
    return
  }
  $('promo-state').textContent = PROMO_STATES[promo.state]
  $('promo-when').textContent = `${lagosTime(promo.start)} → ${lagosTime(promo.end)} (Lagos)`
  $('promo-signups').textContent = promo.state === 'upcoming' ? '0' : promo.signups.toLocaleString()
  $('promo-today').textContent = String(today)
}

/** Registered users and today's sign-ups (/api/account/stats); needs SUPABASE_SERVICE_ROLE_KEY on the server. */
async function loadAccounts() {
  const note = $('acc-note')
  try {
    const response = await fetch('/api/account/stats', { headers: { Authorization: `Bearer ${password}` }, cache: 'no-store' })
    const body = (await response.json().catch(() => ({}))) as {
      users?: number
      today?: number
      promo?: { state: 'upcoming' | 'active' | 'ended'; start: string; end: string; signups: number } | null
      error?: string
    }
    if (response.ok && typeof body.users === 'number') {
      $('acc-users').textContent = body.users.toLocaleString()
      $('acc-today').textContent = String(body.today ?? 0)
      renderPromo(body.promo ?? null, body.today ?? 0)
      note.textContent = 'Optional sign-in (Supabase). Today: since midnight, Lagos time.'
      return
    }
    note.textContent =
      body.error === 'not-configured'
        ? 'Needs SUPABASE_SERVICE_ROLE_KEY in Vercel’s environment variables (then redeploy).'
        : 'Couldn’t load the account numbers.'
  } catch {
    note.textContent = 'Couldn’t load the account numbers.'
  }
}

/** 💬 Subtitles today: served, cache hits vs downloads, the OpenSubtitles quota, SubDL fallbacks and which step found them. */
async function loadSubtitles() {
  const note = $('sb-note')
  try {
    const response = await fetch('/api/subtitles/admin', { headers: { Authorization: `Bearer ${password}` }, cache: 'no-store' })
    const body = (await response.json().catch(() => ({}))) as {
      enabled?: boolean
      served?: number
      cacheHits?: number
      downloads?: number
      notFound?: number
      subdlFallbacks?: number
      osRemaining?: number | null
      osLimited?: boolean
      steps?: Record<string, number>
      configured?: { opensubtitles: boolean; login: boolean; subdl: boolean; redis: boolean }
      outOfSyncToday?: number
      versionSwitches?: number
      communityDefaults?: number
      badTitles?: { slot: string; title: string; reports: number }[]
      reports?: { at: string; title: string; lang: string; version: string | null; offset: number; speed: string; server: string | null }[]
    }
    if (!response.ok || typeof body.served !== 'number') {
      note.textContent = 'Couldn’t load the subtitle numbers.'
      return
    }
    $('sb-served').textContent = body.served.toLocaleString()
    $('sb-hits').textContent = `${(body.cacheHits ?? 0).toLocaleString()} / ${(body.downloads ?? 0).toLocaleString()}`
    $('sb-os').textContent = body.osLimited ? '0 (limit reached)' : body.osRemaining === null || body.osRemaining === undefined ? '–' : String(body.osRemaining)
    $('sb-subdl').textContent = String(body.subdlFallbacks ?? 0)
    const steps = Object.entries(body.steps ?? {}).sort((a, b) => b[1] - a[1])
    $('sb-steps').textContent = steps.length ? `Found by: ${steps.map(([step, n]) => `${step} ${n}`).join(' · ')}` : 'Found by: nothing new yet today.'
    $('sb-sync-count').textContent = `(${body.outOfSyncToday ?? 0} today · ${body.versionSwitches ?? 0} version switches · ${body.communityDefaults ?? 0} fixed by viewers)`
    const list = (id: string, items: string[], empty: string) => {
      const ol = $(id)
      ol.replaceChildren(
        ...(items.length ? items : [empty]).map((text) => {
          const li = document.createElement('li')
          li.textContent = text
          return li
        }),
      )
    }
    list('sb-bad', (body.badTitles ?? []).map((t) => `${t.title}: ${t.reports} report${t.reports === 1 ? '' : 's'}`), 'No reports yet.')
    list(
      'sb-reports',
      (body.reports ?? []).slice(0, 10).map((r) => {
        const speed = r.speed === '1' ? 'normal speed' : `speed ${r.speed.replace('-', '→')}`
        return `${lagosTime(r.at)}: ${r.title} (${r.lang}), ${r.version ?? 'version ?'}, offset ${r.offset > 0 ? '+' : ''}${r.offset}s, ${speed}${r.server ? `, ${r.server}` : ''}`
      }),
      'No recent reports.',
    )
    const c = body.configured
    const missing = c ? [!c.opensubtitles && 'OPENSUBTITLES_API_KEY', !c.login && 'OpenSubtitles login', !c.subdl && 'SUBDL_API_KEY', !c.redis && 'Upstash'].filter(Boolean) : []
    note.textContent = `${body.enabled ? '🟢 On' : '⚪ Off (SUBTITLES_ENABLED)'} · ${(body.notFound ?? 0).toLocaleString()} "No subtitles found" today${missing.length ? ` · Missing: ${missing.join(', ')}` : ''}. Today: since midnight, Lagos time; the OpenSubtitles quota resets at midnight UTC.`
  } catch {
    note.textContent = 'Couldn’t load the subtitle numbers.'
  }
}

/** The welcome popup today (/api/live/ad counts). */
function renderWelcome(ads: Record<AdEvent, number> | undefined) {
  const ids: [string, AdEvent][] = [['wp-shown', 'welcome-shown'], ['wp-signup', 'welcome-signup'], ['wp-login', 'welcome-login'], ['wp-close', 'welcome-close']]
  for (const [id, event] of ids) $(id).textContent = ads ? String(ads[event] ?? 0) : '–'
}

/** The first-visit tour and the Explore tiles today (/api/live/ad counts). */
function renderTour(ads: Record<AdEvent, number> | undefined) {
  const ids: [string, AdEvent][] = [
    ['tour-shown', 'tour-shown'], ['tour-done', 'tour-done'], ['tour-skip', 'tour-skip'], ['tour-replay', 'tour-replay'], ['tour-signup', 'tour-signup'],
    ['ex-movies', 'explore-movies'], ['ex-series', 'explore-series'], ['ex-dramas', 'explore-dramas'], ['ex-football', 'explore-football'],
    ['ex-anime', 'explore-anime'], ['ex-kdrama', 'explore-kdrama'], ['ex-nollywood', 'explore-nollywood'],
    ['nx-shown', 'nexloft-shown'], ['nx-close', 'nexloft-close'], ['nx-talk-spotlight', 'nexloft-talk-spotlight'],
    ['nx-talk-footer', 'nexloft-talk-footer'], ['nx-site-footer', 'nexloft-site-footer'], ['nx-email', 'nexloft-email'],
    ['rf-shown', 'referral-popup-shown'], ['rf-learn', 'referral-popup-learn'], ['rf-never', 'referral-popup-never'], ['rf-close', 'referral-popup-close'],
  ]
  for (const [id, event] of ids) $(id).textContent = ads ? String(ads[event] ?? 0) : '–'
}

/** 👑 Premium users now, the welcome trial's numbers and the Play popup's sign-ups (/api/referral/admin-premium). */
async function loadPremium() {
  const note = $('pr-note')
  try {
    const response = await fetch('/api/referral/admin-premium', { headers: { Authorization: `Bearer ${password}` }, cache: 'no-store' })
    const body = (await response.json().catch(() => ({}))) as {
      premiumUsers?: number
      trialsToday?: number
      activeTrials?: number
      playSignups?: number
      playSignupsToday?: number
      welcomeSignupsPromo?: number
      welcomeSignupsAfter?: number
      welcomeSignupsToday?: number
      tourSignups?: number
      tourSignupsToday?: number
      referrals?: { countedToday: number; completed: number; completedToday: number; suspectedToday: number; suspected: number } | null
      trial?: { enabled: boolean; start: string; hours: number; live?: boolean }
      error?: string
    }
    if (response.ok && typeof body.premiumUsers === 'number') {
      $('pr-users').textContent = body.premiumUsers.toLocaleString()
      const rf = body.referrals
      $('rf-today').textContent = rf ? String(rf.countedToday) : '–'
      $('rf-completed').textContent = rf ? `${rf.completed.toLocaleString()} (${rf.completedToday} today)` : '–'
      $('rf-abuse').textContent = rf ? `${rf.suspectedToday} today (${rf.suspected.toLocaleString()} in all)` : '–'
      if (!rf) $('rf-note').textContent = 'Run supabase/migrations/007_referral_program.sql in Supabase → SQL Editor to switch the referral program on and see these numbers.'
      $('pr-trials-today').textContent = String(body.trialsToday ?? 0)
      $('pr-trials-active').textContent = String(body.activeTrials ?? 0)
      $('pr-play-signups').textContent = `${(body.playSignups ?? 0).toLocaleString()} (${body.playSignupsToday ?? 0} today)`
      $('wp-signups-promo').textContent = (body.welcomeSignupsPromo ?? 0).toLocaleString()
      $('tour-signups').textContent = `${(body.tourSignups ?? 0).toLocaleString()} (${body.tourSignupsToday ?? 0} today)`
      $('wp-signups-after').textContent = (body.welcomeSignupsAfter ?? 0).toLocaleString()
      $('wp-note').textContent = `Sign-ups completed from the popup today: ${body.welcomeSignupsToday ?? 0}. A sign-up counts once its email is confirmed and the account opens the site. Today: since midnight, Lagos time.`
      const trial = body.trial
      const when = trial
        ? !trial.enabled
          ? 'Welcome trial: off (TRIAL_ENABLED=false).'
          : trial.live
            ? `Welcome trial: 🟢 on since ${lagosTime(trial.start)} (Lagos), ${trial.hours}h for each new account.`
            : `Welcome trial: ⏳ starts ${lagosTime(trial.start)} (Lagos), ${trial.hours}h for each new account.`
        : ''
      note.textContent = `${when} Premium: paid, referral, Give ad-free, AD_FREE_EMAILS and the welcome trial (not the promo week). Today: since midnight, Lagos time.`
      return
    }
    note.textContent =
      body.error === 'needs-migration'
        ? 'Run supabase/migrations/004_welcome_trial.sql in Supabase → SQL Editor to see these numbers.'
        : 'Couldn’t load the Premium numbers.'
  } catch {
    note.textContent = 'Couldn’t load the Premium numbers.'
  }
}

async function start() {
  const ok = await refresh()
  if (!ok) return
  savePassword(password)
  $('login').hidden = true
  $('stats').hidden = false
  // Give ad-free: loaded once on unlock (and after each change), not on every refresh.
  void loadAdFree()
  void loadDramasSwitch()
  void loadSeasonalSim()
  window.clearInterval(timer)
  timer = window.setInterval(() => {
    if (document.visibilityState !== 'hidden') void refresh()
  }, REFRESH_MS)
}

export function initAdmin() {
  initAdFree(() => password)
  initPromoEmail(() => password)
  initXmasEmail(() => password)
  initDramasSwitch(() => password)
  initSeasonalSim(() => password)
  // Clears one title's cached subtitles on the server (a stale "No subtitles found", a bad file).
  $('rq-check').addEventListener('click', () => void checkRequestsNow())
  $('sb-flush').addEventListener('submit', (event) => {
    event.preventDefault()
    const id = ($('sb-flush-id') as HTMLInputElement).value.trim()
    const result = $('sb-flush-result')
    result.textContent = 'Clearing…'
    void fetch(`/api/subtitles/admin-flush?tmdbId=${encodeURIComponent(id)}`, { method: 'POST', headers: { Authorization: `Bearer ${password}` } })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as { deleted?: number }
        result.textContent = response.ok ? `Cleared ${body.deleted ?? 0} cached entries for ${id}: the next play searches again.` : 'Couldn’t clear it.'
      })
      .catch(() => {
        result.textContent = 'Couldn’t clear it.'
      })
  })

  $('login').addEventListener('submit', (event) => {
    event.preventDefault()
    password = $<HTMLInputElement>('password').value
    void start()
  })
  $('sign-out').addEventListener('click', () => {
    savePassword('')
    password = ''
    $<HTMLInputElement>('password').value = ''
    showLogin()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && password && $('login').hidden) void refresh()
  })
  password = readPassword()
  if (password) void start()
  else showLogin()
}

if (document.getElementById('login')) initAdmin()
