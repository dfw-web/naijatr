/**
 * Live viewer counter, shared by the Vercel function api/live/[action].ts.
 *
 * Vercel Analytics only sees page views, so someone watching a film for two
 * hours looks gone after a few minutes. Instead, the site sends a small
 * heartbeat once a minute while its tab is visible (src/live/heartbeat.ts):
 * an anonymous random id, whether it's watching or browsing, and what (e.g.
 * "movie:550", "match:123"). Heartbeats go into Upstash Redis (free tier,
 * Vercel Marketplace) and anyone silent for WINDOW_MS no longer counts.
 *
 * Redis (server/redis.ts):
 * - live:now      sorted set of "state|item|sid", scored by the last heartbeat (ms).
 * - live:m:<id>   sorted set of the sids watching football match <id>, for
 *                 "X watching now" on its page; expires when nobody is.
 * - ads:<day>     hash of today's direct-link ads (Lagos date): opened by
 *                 trigger (card, play, football, search, list, episode,
 *                 server), held back by the cooldown or the daily cap, and
 *                 "Too many ads?" banners shown (src/ads/adManager.ts); and the
 *                 Monetag Multitags loaded, or blocked, by zone
 *                 (src/ads/monetag.ts). Kept 8 days.
 * - ads:test:306795  when the second Multitag (zone 306795) first loaded
 *                 anywhere (ms): the "ad test started" marker on /admin/live.
 * - players:<day> hash of today's player stats (Lagos date), "<server>:<event>":
 *                 loads, no playable start within 10 s (most likely the
 *                 viewer's daily limit), automatic switches away, the "daily
 *                 limit" message shown (src/live/playerStats.ts), and calls on
 *                 our NextStream key (/api/play). Kept 8 days.
 * - problems:<day>  hash of today's player problems (src/live/playerProblems.ts):
 *                 "slow" (no ready/play/time event 12 s after opening) and
 *                 "stall" (no time update for 10 s while playing), counted
 *                 "<kind>:server:<server>", "<kind>:device:<device>" and
 *                 "<kind>:source:<in-player source>". Kept 8 days.
 * - problems:titles:<kind>:<day>  sorted set of the titles ("movie:550",
 *                 "tv:1399") with that problem today, by count. Kept 8 days.
 * - problems:recent  list of the last 30 problems (JSON: when, kind, title,
 *                 episode, server, source, device), newest first.
 * - codespecter:key  hash of when NextStream last took ("ok") and refused
 *                 ("rejected") our API key, in ms.
 * - requests:*    titles requested from "Not available on NAIJA TR yet" (./requests.ts).
 * A heartbeat is one Redis command (three or four on a football match page).
 *
 * Imports use `.js` specifiers so the compiled Vercel functions resolve them.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { redis, readRedisEnv, type Command, type RedisEnv } from '../redis.js'
import { checkRequestedTitles, listTitleRequests, parsePlaying, parseTitleRequest, readRequestsEnv, recordPlaying, saveTitleRequest, userOfToken, type RequestsEnv } from './requests.js'

/** Anyone without a heartbeat for this long has left. */
export const WINDOW_MS = 2 * 60 * 1000
/** How long a match's watcher set outlives its last watcher. */
const MATCH_KEY_TTL_S = 5 * 60
/** Old heartbeats are cleared on about one heartbeat in this many (and on every count). */
const CLEANUP_EVERY = 20
const TOP_COUNT = 5

const NOW_KEY = 'live:now'
const matchKey = (id: string) => `live:m:${id}`

const adsKey = (day: string) => `ads:${day}`
const ADS_KEY_TTL_S = 8 * 24 * 60 * 60
export const AD_EVENTS = [
  'card', 'play', 'football', 'search', 'list', 'episode', 'server', 'cooldown', 'cap', 'upsell',
  'multitag-302667', 'multitag-302667-blocked', 'multitag-306795', 'multitag-306795-blocked',
  // The welcome popup for signed-out visitors (src/promo/welcomeStore.ts).
  'welcome-shown', 'welcome-signup', 'welcome-login', 'welcome-close',
  // The first-visit tour (src/promo/tourStore.ts) and the home page's Explore tiles (src/components/ExploreRow.tsx).
  'tour-shown', 'tour-done', 'tour-skip', 'tour-replay', 'tour-signup',
  'explore-movies', 'explore-series', 'explore-dramas', 'explore-football', 'explore-anime', 'explore-kdrama', 'explore-nollywood',
  // "Built by Nexloft Digital" (src/promo/nexloftStore.ts): the spotlight, and taps in it and the footer band.
  'nexloft-shown', 'nexloft-close', 'nexloft-talk-footer', 'nexloft-talk-spotlight', 'nexloft-site-footer', 'nexloft-email',
  // The referral program's daily "Ads are back" popup (src/referral/popupStore.ts).
  'referral-popup-shown', 'referral-popup-learn', 'referral-popup-never', 'referral-popup-close',
] as const
/** Set the first time the second Multitag loads. */
const AD_TEST_KEY = 'ads:test:306795'
export type AdEvent = (typeof AD_EVENTS)[number]
export type AdCounts = Record<AdEvent, number>

const playersKey = (day: string) => `players:${day}`
const KEY_STATUS = 'codespecter:key'
export const PLAYER_SERVERS = ['nextstream', 'embedmaster'] as const
export const PLAYER_EVENTS = ['load', 'nostart', 'fallback', 'limited'] as const
export type PlayerServer = (typeof PLAYER_SERVERS)[number]
export type PlayerEvent = (typeof PLAYER_EVENTS)[number]
/** Per server: today's counts of each player event, and (NextStream) the calls on our key. */
export type PlayerCounts = Record<PlayerServer, Record<PlayerEvent, number>> & { calls: number }
/** Player problems (src/live/playerProblems.ts): slow to start, or stalled mid-show. */
export const PROBLEM_KINDS = ['slow', 'stall'] as const
export const PROBLEM_DEVICES = ['iphone', 'ipad', 'android', 'android-tablet', 'desktop', 'tv'] as const
export type ProblemKind = (typeof PROBLEM_KINDS)[number]
export type ProblemDevice = (typeof PROBLEM_DEVICES)[number]
export interface ProblemReport {
  kind: ProblemKind
  /** "movie:550" or "tv:1399": /admin/live looks the name up. */
  item: string
  /** Series: "s1e3". */
  ep: string | null
  server: PlayerServer
  /** The source picked inside the player's own menu (MovieJoy, VidStore…), when it said. */
  source: string | null
  device: ProblemDevice
}
export interface ProblemCounts {
  totals: Record<ProblemKind, number>
  /** "<kind>:server:<server>", "<kind>:device:<device>", "<kind>:source:<source>" → count. */
  breakdown: Record<string, number>
  /** The titles with the most problems today. */
  titles: { item: string; slow: number; stall: number }[]
  /** The last few, newest first. */
  recent: (ProblemReport & { at: number })[]
}
const problemsKey = (day: string) => `problems:${day}`
const problemTitlesKey = (kind: ProblemKind, day: string) => `problems:titles:${kind}:${day}`
const PROBLEMS_RECENT = 'problems:recent'
const RECENT_KEEP = 30
const TOP_PROBLEM_TITLES = 10

/** CodeSpecter keys are valid for 30 days from the day they're issued. */
export const KEY_VALID_DAYS = 30

/** The date in Lagos (UTC+1 all year), as the site's daily ad cap counts it. */
export const lagosDay = (now: number) => new Date(now + 60 * 60_000).toISOString().slice(0, 10)

const SID = /^[A-Za-z0-9_-]{16,64}$/
const ITEM = /^(movie|tv|match):[1-9]\d{0,11}$/

export type LiveState = 'watch' | 'browse'

export interface LiveEnv extends RedisEnv {
  adminPassword: string
  /** NEXTSTREAM_KEY_ISSUED (YYYY-MM-DD): the day our CodeSpecter key was issued, for its expiry warning. */
  keyIssued?: string
  /** Title requests (./requests.ts): Supabase (whose account), Telegram, NextStream, TMDB and the cron secret. */
  requests?: RequestsEnv
}

export function readLiveEnv(env: Record<string, string | undefined>): LiveEnv {
  return { ...readRedisEnv(env), adminPassword: env.ADMIN_PASSWORD ?? '', keyIssued: env.NEXTSTREAM_KEY_ISSUED?.trim() ?? '', requests: readRequestsEnv(env) }
}

export interface Heartbeat {
  sid: string
  state: LiveState
  item: string | null
}

/** A valid heartbeat, or null. Watching needs an item; browsing may name the page's (e.g. a match). */
export function parseHeartbeat(body: unknown): Heartbeat | null {
  const b = body as Record<string, unknown> | null
  if (!b || typeof b !== 'object') return null
  const { sid, state, item } = b
  if (typeof sid !== 'string' || !SID.test(sid)) return null
  if (state !== 'watch' && state !== 'browse') return null
  if (item !== undefined && item !== null && (typeof item !== 'string' || !ITEM.test(item))) return null
  if (state === 'watch' && !item) return null
  return { sid, state, item: (item as string | null | undefined) ?? null }
}

/** Records a heartbeat. For a football match, also answers how many are watching it. */
export async function recordHeartbeat(
  env: LiveEnv,
  beat: Heartbeat,
  now: number,
  fetchImpl: typeof fetch = fetch,
  random: () => number = Math.random,
): Promise<{ watching?: number }> {
  const since = now - WINDOW_MS
  const match = beat.item?.startsWith('match:') ? beat.item.slice('match:'.length) : null
  const commands: Command[] = [['ZADD', NOW_KEY, now, `${beat.state}|${beat.item ?? ''}|${beat.sid}`]]
  if (random() < 1 / CLEANUP_EVERY) commands.push(['ZREMRANGEBYSCORE', NOW_KEY, '-inf', `(${since}`])
  if (match) {
    if (beat.state === 'watch') commands.push(['ZADD', matchKey(match), now, beat.sid], ['EXPIRE', matchKey(match), MATCH_KEY_TTL_S])
    commands.push(['ZCOUNT', matchKey(match), since, '+inf'])
  }
  const results = await redis(env, commands, fetchImpl)
  if (!match || !results) return {}
  const watching = Number(results.at(-1))
  return Number.isFinite(watching) ? { watching } : {}
}

/** A valid ad report ({ event }), or null. */
export function parseAdEvent(body: unknown): AdEvent | null {
  const event = (body as { event?: unknown } | null)?.event
  return AD_EVENTS.includes(event as AdEvent) ? (event as AdEvent) : null
}

/** Counts one ad event for today. */
export async function recordAdEvent(env: LiveEnv, event: AdEvent, now: number, fetchImpl: typeof fetch = fetch) {
  const key = adsKey(lagosDay(now))
  const commands: Command[] = [['HINCRBY', key, event, 1], ['EXPIRE', key, ADS_KEY_TTL_S]]
  if (event === 'multitag-306795') commands.push(['SET', AD_TEST_KEY, now, 'NX'])
  await redis(env, commands, fetchImpl)
}

/** Redis's HGETALL answer ([field, value, ...]) as today's counts. */
function adCounts(flat: unknown): AdCounts {
  const counts = Object.fromEntries(AD_EVENTS.map((event) => [event, 0])) as AdCounts
  if (!Array.isArray(flat)) return counts
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const event = String(flat[i]) as AdEvent
    if (AD_EVENTS.includes(event)) counts[event] = Number(flat[i + 1]) || 0
  }
  return counts
}

/** A valid player report ({ server, event }), or null. */
export function parsePlayerEvent(body: unknown): { server: PlayerServer; event: PlayerEvent } | null {
  const b = body as { server?: unknown; event?: unknown } | null
  if (!PLAYER_SERVERS.includes(b?.server as PlayerServer) || !PLAYER_EVENTS.includes(b?.event as PlayerEvent)) return null
  return { server: b!.server as PlayerServer, event: b!.event as PlayerEvent }
}

/** Counts one player event for today. */
export async function recordPlayerEvent(env: RedisEnv, server: PlayerServer, event: PlayerEvent, now: number, fetchImpl: typeof fetch = fetch) {
  const key = playersKey(lagosDay(now))
  await redis(env, [['HINCRBY', key, `${server}:${event}`, 1], ['EXPIRE', key, ADS_KEY_TTL_S]], fetchImpl)
}

/** A valid problem report, or null (only known values: nothing free-form reaches Redis or /admin/live). */
export function parseProblem(body: unknown): ProblemReport | null {
  const b = body as Record<string, unknown> | null
  if (!b || typeof b !== 'object') return null
  const kind = b.kind as ProblemKind
  const server = b.server as PlayerServer
  const device = b.device as ProblemDevice
  if (!PROBLEM_KINDS.includes(kind) || !PLAYER_SERVERS.includes(server) || !PROBLEM_DEVICES.includes(device)) return null
  if (typeof b.item !== 'string' || !/^(movie|tv):\d{1,9}$/.test(b.item)) return null
  const ep = typeof b.ep === 'string' && /^s\d{1,3}e\d{1,4}$/.test(b.ep) ? b.ep : null
  const source = typeof b.source === 'string' && /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,23}$/.test(b.source) ? b.source : null
  return { kind, item: b.item, ep, server, source, device }
}

/** Counts one player problem for today, and keeps it among the recent ones. */
export async function recordProblem(env: RedisEnv, report: ProblemReport, now: number, fetchImpl: typeof fetch = fetch) {
  const day = lagosDay(now)
  const key = problemsKey(day)
  const titles = problemTitlesKey(report.kind, day)
  const fields = [`${report.kind}:server:${report.server}`, `${report.kind}:device:${report.device}`]
  if (report.source) fields.push(`${report.kind}:source:${report.source}`)
  const commands: Command[] = [
    ...fields.map((field): Command => ['HINCRBY', key, field, 1]),
    ['EXPIRE', key, ADS_KEY_TTL_S],
    ['ZINCRBY', titles, 1, report.item],
    ['EXPIRE', titles, ADS_KEY_TTL_S],
    ['LPUSH', PROBLEMS_RECENT, JSON.stringify({ at: now, ...report })],
    ['LTRIM', PROBLEMS_RECENT, 0, RECENT_KEEP - 1],
    ['EXPIRE', PROBLEMS_RECENT, ADS_KEY_TTL_S],
  ]
  await redis(env, commands, fetchImpl)
}

/** Redis's ZRANGE … WITHSCORES answer as item → count. */
function scores(flat: unknown): Map<string, number> {
  const out = new Map<string, number>()
  if (!Array.isArray(flat)) return out
  for (let i = 0; i + 1 < flat.length; i += 2) out.set(String(flat[i]), Number(flat[i + 1]) || 0)
  return out
}

function problemCounts(breakdownFlat: unknown, slowFlat: unknown, stallFlat: unknown, recentRaw: unknown): ProblemCounts {
  const breakdown = hash(breakdownFlat)
  const totals = Object.fromEntries(
    PROBLEM_KINDS.map((kind) => [kind, PLAYER_SERVERS.reduce((sum, server) => sum + (breakdown[`${kind}:server:${server}`] ?? 0), 0)]),
  ) as Record<ProblemKind, number>
  const slow = scores(slowFlat)
  const stall = scores(stallFlat)
  const titles = [...new Set([...slow.keys(), ...stall.keys()])]
    .map((item) => ({ item, slow: slow.get(item) ?? 0, stall: stall.get(item) ?? 0 }))
    .sort((a, b) => b.slow + b.stall - (a.slow + a.stall) || a.item.localeCompare(b.item))
    .slice(0, TOP_PROBLEM_TITLES)
  const recent: ProblemCounts['recent'] = []
  for (const raw of Array.isArray(recentRaw) ? recentRaw : []) {
    try {
      const parsed = JSON.parse(String(raw)) as Record<string, unknown>
      const report = parseProblem(parsed)
      if (report && typeof parsed.at === 'number') recent.push({ ...report, at: parsed.at })
    } catch {
      // Skipped.
    }
  }
  return { totals, breakdown, titles, recent }
}

/** What /api/play saw: a call on our NextStream key, or NextStream taking or refusing the key. */
export async function recordPlayReport(env: RedisEnv, report: 'call' | 'key-ok' | 'key-rejected', now: number, fetchImpl: typeof fetch = fetch) {
  if (report === 'call') {
    const key = playersKey(lagosDay(now))
    await redis(env, [['HINCRBY', key, 'nextstream:calls', 1], ['EXPIRE', key, ADS_KEY_TTL_S]], fetchImpl)
  } else {
    await redis(env, [['HSET', KEY_STATUS, report === 'key-ok' ? 'ok' : 'rejected', now]], fetchImpl)
  }
}

/** Redis's HGETALL answer ([field, value, ...]) as an object. */
function hash(flat: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (!Array.isArray(flat)) return out
  for (let i = 0; i + 1 < flat.length; i += 2) out[String(flat[i])] = Number(flat[i + 1]) || 0
  return out
}

function playerCounts(flat: unknown): PlayerCounts {
  const fields = hash(flat)
  const counts = { calls: fields['nextstream:calls'] ?? 0 } as PlayerCounts
  for (const server of PLAYER_SERVERS) {
    counts[server] = Object.fromEntries(PLAYER_EVENTS.map((event) => [event, fields[`${server}:${event}`] ?? 0])) as Record<PlayerEvent, number>
  }
  return counts
}

export interface KeyStatus {
  /** NEXTSTREAM_KEY_ISSUED, when set and valid. */
  issued: string | null
  /** 30 days after it was issued (ms), or null without NEXTSTREAM_KEY_ISSUED. */
  expiresAt: number | null
  /** When NextStream last took / refused the key (ms). */
  okAt: number | null
  rejectedAt: number | null
}

function keyStatus(env: LiveEnv, flat: unknown): KeyStatus {
  const fields = hash(flat)
  const given = env.keyIssued ?? ''
  const issued = /^\d{4}-\d{2}-\d{2}$/.test(given) && !Number.isNaN(Date.parse(given)) ? given : null
  return {
    issued,
    expiresAt: issued ? Date.parse(`${issued}T00:00:00Z`) + KEY_VALID_DAYS * 24 * 60 * 60_000 : null,
    okAt: fields.ok || null,
    rejectedAt: fields.rejected || null,
  }
}

export interface LiveCount {
  watching: number
  browsing: number
  /** What's being watched, most viewers first. */
  top: { item: string; viewers: number }[]
  /** Today's direct-link ads and Multitag loads (Lagos date). */
  ads: AdCounts
  /** When the second Multitag (zone 306795) first loaded (ms), or null. */
  adTestStartedAt: number | null
  /** Today's player stats per server (Lagos date). */
  players: PlayerCounts
  /** Our CodeSpecter (NextStream) API key. */
  key: KeyStatus
  /** Today's player problems: slow starts and stalls (Lagos date). */
  problems: ProblemCounts
}

/** Everyone seen in the last WINDOW_MS, each counted once (their latest heartbeat). */
export async function countLive(env: LiveEnv, now: number, fetchImpl: typeof fetch = fetch): Promise<LiveCount | null> {
  const since = now - WINDOW_MS
  const results = await redis(
    env,
    [
      ['ZREMRANGEBYSCORE', NOW_KEY, '-inf', `(${since}`],
      ['ZRANGE', NOW_KEY, since, '+inf', 'BYSCORE', 'WITHSCORES'],
      ['HGETALL', adsKey(lagosDay(now))],
      ['HGETALL', playersKey(lagosDay(now))],
      ['HGETALL', KEY_STATUS],
      ['GET', AD_TEST_KEY],
      ['HGETALL', problemsKey(lagosDay(now))],
      ['ZRANGE', problemTitlesKey('slow', lagosDay(now)), 0, TOP_PROBLEM_TITLES * 3 - 1, 'REV', 'WITHSCORES'],
      ['ZRANGE', problemTitlesKey('stall', lagosDay(now)), 0, TOP_PROBLEM_TITLES * 3 - 1, 'REV', 'WITHSCORES'],
      ['LRANGE', PROBLEMS_RECENT, 0, RECENT_KEEP - 1],
    ],
    fetchImpl,
  )
  const flat = results?.[1]
  if (!Array.isArray(flat)) return null
  const latest = new Map<string, { state: string; item: string; at: number }>()
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const [state, item, sid] = String(flat[i]).split('|')
    const at = Number(flat[i + 1])
    if (!sid) continue
    const seen = latest.get(sid)
    if (!seen || at > seen.at) latest.set(sid, { state, item, at })
  }
  const viewers = new Map<string, number>()
  let watching = 0
  let browsing = 0
  for (const { state, item } of latest.values()) {
    if (state === 'watch' && item) {
      watching++
      viewers.set(item, (viewers.get(item) ?? 0) + 1)
    } else {
      browsing++
    }
  }
  const top = [...viewers]
    .map(([item, count]) => ({ item, viewers: count }))
    .sort((a, b) => b.viewers - a.viewers || a.item.localeCompare(b.item))
    .slice(0, TOP_COUNT)
  return { watching, browsing, top, ads: adCounts(results?.[2]), adTestStartedAt: Number(results?.[5]) || null, players: playerCounts(results?.[3]), key: keyStatus(env, results?.[4]), problems: problemCounts(results?.[6], results?.[7], results?.[8], results?.[9]) }
}

const digest = (value: string) => createHash('sha256').update(value).digest()

/** Constant-time password check. Never true while ADMIN_PASSWORD is unset. */
export function isAdmin(env: LiveEnv, authorization: string | undefined): boolean {
  if (!env.adminPassword) return false
  const given = /^Bearer (.+)$/.exec(authorization ?? '')?.[1] ?? ''
  return timingSafeEqual(digest(given), digest(env.adminPassword))
}

const sendJson = (res: ServerResponse, status: number, body: unknown) => {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

/** The request's JSON body (Vercel may have parsed it already). */
async function readJsonBody(req: IncomingMessage & { body?: unknown }): Promise<unknown> {
  if (req.body && typeof req.body === 'object') return req.body
  if (typeof req.body === 'string') return JSON.parse(req.body)
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > 2048) throw new Error('too large')
  }
  return JSON.parse(raw || 'null')
}

const clientIp = (req: IncomingMessage) =>
  String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || String(req.headers['x-real-ip'] ?? '') || req.socket?.remoteAddress || 'unknown'

/** The daily Vercel cron (Authorization: Bearer <CRON_SECRET>), or the admin. */
function isCronOrAdmin(env: LiveEnv, requests: RequestsEnv, authorization: string | undefined): boolean {
  if (isAdmin(env, authorization)) return true
  if (!requests.cronSecret) return false
  const given = /^Bearer (.+)$/.exec(authorization ?? '')?.[1] ?? ''
  return timingSafeEqual(digest(given), digest(requests.cronSecret))
}

/**
 * Serves POST /api/live/heartbeat, /ad, /player, /problem, /request and /playing, GET
 * /api/live/count and /requests (admin only), and GET /requests-check (the
 * daily cron, or the admin).
 */
export async function handleLive(
  env: LiveEnv,
  action: string,
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
  fetchImpl: typeof fetch = fetch,
  now = Date.now(),
) {
  if (action === 'heartbeat') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method' })
    let body: unknown
    try {
      body = await readJsonBody(req)
    } catch {
      return sendJson(res, 400, { error: 'bad-request' })
    }
    const beat = parseHeartbeat(body)
    if (!beat) return sendJson(res, 400, { error: 'bad-request' })
    return sendJson(res, 200, await recordHeartbeat(env, beat, now, fetchImpl))
  }
  if (action === 'ad') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method' })
    let body: unknown
    try {
      body = await readJsonBody(req)
    } catch {
      return sendJson(res, 400, { error: 'bad-request' })
    }
    const event = parseAdEvent(body)
    if (!event) return sendJson(res, 400, { error: 'bad-request' })
    await recordAdEvent(env, event, now, fetchImpl)
    return sendJson(res, 200, {})
  }
  if (action === 'player') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method' })
    let body: unknown
    try {
      body = await readJsonBody(req)
    } catch {
      return sendJson(res, 400, { error: 'bad-request' })
    }
    const report = parsePlayerEvent(body)
    if (!report) return sendJson(res, 400, { error: 'bad-request' })
    await recordPlayerEvent(env, report.server, report.event, now, fetchImpl)
    return sendJson(res, 200, {})
  }
  if (action === 'problem') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method' })
    let body: unknown
    try {
      body = await readJsonBody(req)
    } catch {
      return sendJson(res, 400, { error: 'bad-request' })
    }
    const report = parseProblem(body)
    if (!report) return sendJson(res, 400, { error: 'bad-request' })
    await recordProblem(env, report, now, fetchImpl)
    return sendJson(res, 200, {})
  }
  if (action === 'request' || action === 'requests' || action === 'requests-check' || action === 'playing') {
    const requests = env.requests ?? readRequestsEnv({})
    const store = { ...requests, redisUrl: env.redisUrl, redisToken: env.redisToken }
    if (action === 'request') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method' })
      let body: unknown
      try {
        body = await readJsonBody(req)
      } catch {
        return sendJson(res, 400, { error: 'bad-request' })
      }
      const request = parseTitleRequest(body)
      if (!request) return sendJson(res, 400, { error: 'bad-request' })
      const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
      const userId = await userOfToken(store, token, fetchImpl)
      const result = await saveTitleRequest(store, request, userId, clientIp(req), now, fetchImpl)
      return sendJson(res, result.status, result.body)
    }
    if (action === 'playing') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method' })
      let body: unknown
      try {
        body = await readJsonBody(req)
      } catch {
        return sendJson(res, 400, { error: 'bad-request' })
      }
      const report = parsePlaying(body)
      if (!report) return sendJson(res, 400, { error: 'bad-request' })
      await recordPlaying(store, report, clientIp(req), now, fetchImpl)
      return sendJson(res, 200, {})
    }
    if (action === 'requests') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method' })
      if (!isAdmin(env, req.headers.authorization)) return sendJson(res, 401, { error: 'unauthorized' })
      const list = await listTitleRequests(store, fetchImpl)
      return list ? sendJson(res, 200, list) : sendJson(res, 502, { error: 'store-unavailable' })
    }
    if (req.method !== 'GET' && req.method !== 'POST') return sendJson(res, 405, { error: 'method' })
    if (!isCronOrAdmin(env, requests, req.headers.authorization)) return sendJson(res, 401, { error: 'unauthorized' })
    const summary = await checkRequestedTitles(store, now, fetchImpl)
    return summary ? sendJson(res, 200, summary) : sendJson(res, 502, { error: 'store-unavailable' })
  }
  if (action === 'count') {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'method' })
    if (!env.adminPassword) return sendJson(res, 503, { error: 'not-configured' })
    if (!isAdmin(env, req.headers.authorization)) return sendJson(res, 401, { error: 'unauthorized' })
    if (!env.redisUrl || !env.redisToken) return sendJson(res, 503, { error: 'no-store' })
    const count = await countLive(env, now, fetchImpl)
    return count ? sendJson(res, 200, count) : sendJson(res, 502, { error: 'store-unavailable' })
  }
  sendJson(res, 404, { error: 'not-found' })
}
