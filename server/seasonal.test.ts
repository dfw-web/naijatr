import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { handleAccount, type AccountEnv } from './account/handlers'
import { readSeasonalEnv, SIMULATE_KEY, type SeasonalEnv } from './seasonal'

const SEASONAL: SeasonalEnv = {
  ...readSeasonalEnv(
    { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-key', ADMIN_PASSWORD: 'open sesame', SEASONAL_PREVIEW_EMAIL: 'owner@gmail.com' },
    { redisUrl: '', redisToken: '' },
  ),
  redisUrl: 'https://redis.test',
  redisToken: 'redis-token',
}
const ENV: AccountEnv = { url: 'https://proj.supabase.co', serviceKey: 'service-key', adminPassword: 'open sesame', promo: null, seasonal: SEASONAL }

function fakeResponse() {
  const res = {
    statusCode: 200,
    body: '',
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) {
      res.headers[name] = value
    },
    end(body?: string) {
      res.body = body ?? ''
    },
  }
  return res
}

const request = (method: string, authorization?: string, body?: unknown) =>
  ({ method, headers: authorization ? { authorization } : {}, body }) as unknown as IncomingMessage

async function call(action: string, req: IncomingMessage, fetchImpl: typeof fetch) {
  const res = fakeResponse()
  await handleAccount(ENV, action, req, res as unknown as ServerResponse, fetchImpl)
  return { status: res.statusCode, json: JSON.parse(res.body) as Record<string, unknown>, headers: res.headers }
}

/** Supabase answers for each token; Redis holds the simulator's choice. */
function backend(users: Record<string, { email: string; email_confirmed_at?: string | null }>, store: Record<string, string> = {}) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/auth/v1/user')) {
      const token = /^Bearer (.+)$/.exec((init!.headers as Record<string, string>).Authorization)?.[1] ?? ''
      const user = users[token]
      return user
        ? new Response(JSON.stringify({ id: 'id', email_confirmed_at: '2026-01-01T00:00:00Z', ...user }))
        : new Response('{}', { status: 401 })
    }
    if (url === 'https://redis.test/pipeline') {
      const commands = JSON.parse(String(init!.body)) as string[][]
      return new Response(
        JSON.stringify(
          commands.map(([name, key, value]) => {
            if (name === 'GET') return { result: store[key] ?? null }
            if (name === 'SET') store[key] = value
            if (name === 'DEL') delete store[key]
            return { result: 'OK' }
          }),
        ),
      )
    }
    throw new Error(`unexpected ${url}`)
  }) as unknown as typeof fetch
}

const USERS = {
  owner: { email: 'owner@gmail.com' },
  ownerDots: { email: 'Ow.ner+movies@gmail.com' },
  ownerUnconfirmed: { email: 'owner@gmail.com', email_confirmed_at: null },
  someone: { email: 'someone@example.com' },
}

describe('/api/account/seasonal (the owner’s Christmas preview)', () => {
  it('says preview only to the owner’s confirmed account, with the simulator’s choice', async () => {
    const fetchImpl = backend(USERS, { [SIMULATE_KEY]: 'dec25' })
    const owner = await call('seasonal', request('GET', 'Bearer owner'), fetchImpl)
    expect(owner).toMatchObject({ status: 200, json: { preview: true, simulate: 'dec25' } })
    expect(owner.headers['Cache-Control']).toContain('no-store')
    expect((await call('seasonal', request('GET', 'Bearer ownerDots'), fetchImpl)).json).toEqual({ preview: true, simulate: 'dec25' })
    expect((await call('seasonal', request('GET', 'Bearer ownerUnconfirmed'), fetchImpl)).json).toEqual({ preview: false })
    expect((await call('seasonal', request('GET', 'Bearer someone'), fetchImpl)).json).toEqual({ preview: false })
    expect((await call('seasonal', request('GET', 'Bearer expired'), fetchImpl)).json).toEqual({ preview: false })
    expect((await call('seasonal', request('GET'), fetchImpl)).json).toEqual({ preview: false })
  })

  it('has no simulation until one is set', async () => {
    expect((await call('seasonal', request('GET', 'Bearer owner'), backend(USERS))).json).toEqual({ preview: true, simulate: null })
  })

  it('defaults to the owner’s address when SEASONAL_PREVIEW_EMAIL isn’t set', () => {
    expect(readSeasonalEnv({}, { redisUrl: '', redisToken: '' }).owner).toBe('brunoeneh234@gmail.com')
  })
})

describe('/api/account/seasonal-sim (/admin/live’s date simulator)', () => {
  it('needs the admin password', async () => {
    const fetchImpl = backend(USERS)
    expect((await call('seasonal-sim', request('GET'), fetchImpl)).status).toBe(401)
    expect((await call('seasonal-sim', request('POST', 'Bearer wrong', { simulate: 'dec1' }), fetchImpl)).status).toBe(401)
    // A user's own token isn't the admin password either.
    expect((await call('seasonal-sim', request('POST', 'Bearer owner', { simulate: 'dec1' }), fetchImpl)).status).toBe(401)
  })

  it('sets, reads and clears the choice (only the owner sees it), and refuses anything else', async () => {
    const store: Record<string, string> = {}
    const fetchImpl = backend(USERS, store)
    const admin = 'Bearer open sesame'
    expect((await call('seasonal-sim', request('POST', admin, { simulate: 'jan1' }), fetchImpl)).json).toEqual({ simulate: 'jan1' })
    expect(store[SIMULATE_KEY]).toBe('jan1')
    expect((await call('seasonal-sim', request('GET', admin), fetchImpl)).json).toEqual({ simulate: 'jan1' })
    expect((await call('seasonal', request('GET', 'Bearer owner'), fetchImpl)).json).toEqual({ preview: true, simulate: 'jan1' })
    expect((await call('seasonal', request('GET', 'Bearer someone'), fetchImpl)).json).toEqual({ preview: false })
    expect((await call('seasonal-sim', request('POST', admin, { simulate: 'easter' }), fetchImpl)).status).toBe(400)
    expect((await call('seasonal-sim', request('POST', admin, { simulate: null }), fetchImpl)).json).toEqual({ simulate: null })
    expect(store[SIMULATE_KEY]).toBeUndefined()
  })
})
