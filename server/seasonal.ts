/**
 * The Christmas theme's server side (src/seasonal/): the owner's early preview
 * and /admin/live's date simulator, served by api/account/[action].ts.
 *
 * - GET /api/account/seasonal (the signed-in user's own access token): whether
 *   this account is the owner's (SEASONAL_PREVIEW_EMAIL, else the built-in
 *   address; Gmail dots and +tags ignored), checked with Supabase. The owner
 *   gets { preview: true, simulate } (simulate: the simulator's choice or
 *   null); everyone else { preview: false }. The address never reaches the
 *   browser.
 * - GET / POST /api/account/seasonal-sim (ADMIN_PASSWORD): reads or sets the
 *   simulator's choice { simulate: "dec1" | "dec25" | "dec31" | "jan1" |
 *   "normal" | null }, kept in Redis (seasonal:simulate). Only the owner's
 *   answer above carries it, so it changes nothing for anyone else.
 *
 * Imports use `.js` specifiers so the compiled Vercel functions resolve them.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isAdmin } from './live/handlers.js'
import { hasRedis, redis, type RedisEnv } from './redis.js'
import { normalizeEmail } from './referral/rules.js'

const DEFAULT_OWNER = 'brunoeneh234@gmail.com'
export const SIMULATE_KEY = 'seasonal:simulate'
const CHOICES = new Set(['dec1', 'dec10', 'dec24', 'dec25', 'dec28', 'dec31', 'jan1', 'normal'])
const TIMEOUT_MS = 5000

export interface SeasonalEnv extends RedisEnv {
  supabaseUrl: string
  /** Any key Supabase's /auth/v1/user accepts as `apikey` (the service role key here). */
  supabaseKey: string
  adminPassword: string
  owner: string
}

export function readSeasonalEnv(env: Record<string, string | undefined>, redisEnv: RedisEnv): SeasonalEnv {
  return {
    ...redisEnv,
    supabaseUrl: (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, ''),
    supabaseKey: (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim(),
    adminPassword: env.ADMIN_PASSWORD ?? '',
    owner: normalizeEmail(env.SEASONAL_PREVIEW_EMAIL?.trim() || DEFAULT_OWNER),
  }
}

const sendJson = (res: ServerResponse, status: number, body: unknown) => {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store, private')
  res.end(JSON.stringify(body))
}

/** The email of the account an access token belongs to, checked by Supabase itself. */
async function emailOf(env: SeasonalEnv, token: string, fetchImpl: typeof fetch): Promise<string | null> {
  if (!env.supabaseUrl || !env.supabaseKey) return null
  try {
    const response = await fetchImpl(`${env.supabaseUrl}/auth/v1/user`, {
      headers: { apikey: env.supabaseKey, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) return null
    const body = (await response.json().catch(() => null)) as { email?: unknown; email_confirmed_at?: unknown; confirmed_at?: unknown } | null
    // A confirmed address only: the inbox's owner proved it's theirs.
    if (!body?.email_confirmed_at && !body?.confirmed_at) return null
    return typeof body.email === 'string' && body.email ? body.email : null
  } catch {
    return null
  }
}

async function readChoice(env: SeasonalEnv, fetchImpl: typeof fetch): Promise<string | null> {
  const [value] = (await redis(env, [['GET', SIMULATE_KEY]], fetchImpl)) ?? []
  return typeof value === 'string' && CHOICES.has(value) ? value : null
}

async function readBody(req: IncomingMessage & { body?: unknown }): Promise<unknown> {
  if (req.body && typeof req.body === 'object') return req.body
  if (typeof req.body === 'string') return JSON.parse(req.body)
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > 512) throw new Error('too large')
  }
  return JSON.parse(raw || 'null')
}

/** Handles "seasonal" and "seasonal-sim"; false for any other action. */
export async function handleSeasonal(
  env: SeasonalEnv,
  action: string,
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (action === 'seasonal') {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'method' }), true
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    const email = token ? await emailOf(env, token, fetchImpl) : null
    if (!email || normalizeEmail(email) !== env.owner) return sendJson(res, 200, { preview: false }), true
    return sendJson(res, 200, { preview: true, simulate: await readChoice(env, fetchImpl) }), true
  }
  if (action === 'seasonal-sim') {
    if (req.method !== 'GET' && req.method !== 'POST') return sendJson(res, 405, { error: 'method' }), true
    if (!env.adminPassword) return sendJson(res, 503, { error: 'not-configured' }), true
    if (!isAdmin({ redisUrl: '', redisToken: '', adminPassword: env.adminPassword }, req.headers.authorization)) {
      return sendJson(res, 401, { error: 'unauthorized' }), true
    }
    if (!hasRedis(env)) return sendJson(res, 503, { error: 'no-store' }), true
    if (req.method === 'GET') return sendJson(res, 200, { simulate: await readChoice(env, fetchImpl) }), true
    let simulate: unknown
    try {
      simulate = ((await readBody(req)) as { simulate?: unknown } | null)?.simulate
    } catch {
      return sendJson(res, 400, { error: 'bad-request' }), true
    }
    if (simulate !== null && !(typeof simulate === 'string' && CHOICES.has(simulate))) return sendJson(res, 400, { error: 'bad-request' }), true
    const saved = await redis(env, [simulate === null ? ['DEL', SIMULATE_KEY] : ['SET', SIMULATE_KEY, simulate]], fetchImpl)
    if (!saved) return sendJson(res, 502, { error: 'store-unavailable' }), true
    return sendJson(res, 200, { simulate }), true
  }
  return false
}
