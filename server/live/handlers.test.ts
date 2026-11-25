import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { countLive, handleLive, isAdmin, lagosDay, parseHeartbeat, readLiveEnv, recordHeartbeat, WINDOW_MS, type LiveEnv } from './handlers'

const NOW = Date.parse('2026-10-18T12:00:00Z')
const SID = 'a1b2c3d4-e5f6-4789-abcd-ef0123456789'
const ENV: LiveEnv = { redisUrl: 'https://redis.example.com', redisToken: 'redis-token', adminPassword: 'open sesame' }

/** A stand-in for Upstash's REST pipeline: records the commands, answers with `results`. */
function upstash(results: unknown[] = []) {
  const calls: string[][][] = []
  const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)) as string[][])
    return new Response(JSON.stringify(results.map((result) => ({ result }))))
  })
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls, mock: fetchImpl }
}

function fakeResponse() {
  const res = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: '',
    setHeader(name: string, value: string) {
      res.headers[name.toLowerCase()] = value
    },
    end(body?: string) {
      res.body = body ?? ''
    },
  }
  return res
}

const request = (method: string, body?: unknown, authorization?: string) =>
  ({ method, body, headers: authorization ? { authorization } : {} }) as unknown as IncomingMessage & { body?: unknown }

async function call(action: string, req: IncomingMessage & { body?: unknown }, fetchImpl: typeof fetch, env = ENV) {
  const res = fakeResponse()
  await handleLive(env, action, req, res as unknown as ServerResponse, fetchImpl, NOW)
  return { ...res, json: JSON.parse(res.body) as Record<string, unknown> }
}

describe('heartbeats', () => {
  it('accepts an anonymous id plus what is being watched, and nothing else', () => {
    expect(parseHeartbeat({ sid: SID, state: 'watch', item: 'movie:550' })).toEqual({ sid: SID, state: 'watch', item: 'movie:550' })
    expect(parseHeartbeat({ sid: SID, state: 'browse' })).toEqual({ sid: SID, state: 'browse', item: null })
    expect(parseHeartbeat({ sid: SID, state: 'browse', item: 'match:9338247101' })).toMatchObject({ item: 'match:9338247101' })
    expect(parseHeartbeat({ sid: SID, state: 'watch' })).toBeNull()
    expect(parseHeartbeat({ sid: 'short', state: 'browse' })).toBeNull()
    expect(parseHeartbeat({ sid: SID, state: 'browse', item: 'movie:550|x' })).toBeNull()
    expect(parseHeartbeat({ sid: SID, state: 'browse', item: 'person:1' })).toBeNull()
    expect(parseHeartbeat({ sid: `${SID}|tv:1`, state: 'browse' })).toBeNull()
    expect(parseHeartbeat(null)).toBeNull()
  })

  it('stores a film heartbeat with one Redis command', async () => {
    const { fetchImpl, calls, mock } = upstash([1])
    expect(await recordHeartbeat(ENV, { sid: SID, state: 'watch', item: 'movie:550' }, NOW, fetchImpl, () => 0.5)).toEqual({})
    expect(calls).toEqual([[['ZADD', 'live:now', String(NOW), `watch|movie:550|${SID}`]]])
    const [url, init] = mock.mock.calls[0]
    expect(url).toBe('https://redis.example.com/pipeline')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer redis-token')
  })

  it('clears old heartbeats now and then', async () => {
    const { fetchImpl, calls } = upstash([1, 0])
    await recordHeartbeat(ENV, { sid: SID, state: 'browse', item: null }, NOW, fetchImpl, () => 0.01)
    expect(calls[0][1]).toEqual(['ZREMRANGEBYSCORE', 'live:now', '-inf', `(${NOW - WINDOW_MS}`])
  })

  it('tracks who is watching a match and answers how many are', async () => {
    const { fetchImpl, calls } = upstash([1, 1, 1, 4])
    const answer = await recordHeartbeat(ENV, { sid: SID, state: 'watch', item: 'match:123' }, NOW, fetchImpl, () => 0.5)
    expect(answer).toEqual({ watching: 4 })
    expect(calls[0]).toEqual([
      ['ZADD', 'live:now', String(NOW), `watch|match:123|${SID}`],
      ['ZADD', 'live:m:123', String(NOW), SID],
      ['EXPIRE', 'live:m:123', '300'],
      ['ZCOUNT', 'live:m:123', String(NOW - WINDOW_MS), '+inf'],
    ])
  })

  it('only counts someone on a match page who is not watching, without adding them', async () => {
    const { fetchImpl, calls } = upstash([1, 7])
    expect(await recordHeartbeat(ENV, { sid: SID, state: 'browse', item: 'match:123' }, NOW, fetchImpl, () => 0.5)).toEqual({ watching: 7 })
    expect(calls[0].map((command) => command[0])).toEqual(['ZADD', 'ZCOUNT'])
  })

  it('answers quietly when the store is missing or down', async () => {
    const down = vi.fn(async () => new Response('nope', { status: 500 })) as unknown as typeof fetch
    expect(await recordHeartbeat(ENV, { sid: SID, state: 'watch', item: 'match:1' }, NOW, down)).toEqual({})
    const none = vi.fn() as unknown as typeof fetch
    const { json, statusCode } = await call('heartbeat', request('POST', { sid: SID, state: 'browse' }), none, { ...ENV, redisUrl: '', redisToken: '' })
    expect(statusCode).toBe(200)
    expect(json).toEqual({})
    expect(none).not.toHaveBeenCalled()
  })

  it('rejects bad heartbeats and other methods', async () => {
    const { fetchImpl } = upstash()
    expect((await call('heartbeat', request('POST', { sid: SID, state: 'watch' }), fetchImpl)).statusCode).toBe(400)
    expect((await call('heartbeat', request('POST', '{oops'), fetchImpl)).statusCode).toBe(400)
    expect((await call('heartbeat', request('GET'), fetchImpl)).statusCode).toBe(405)
    expect((await call('nope', request('GET'), fetchImpl)).statusCode).toBe(404)
  })
})

describe('ad reports', () => {
  it("counts today's ads by trigger and the held-back ones, by Lagos date", async () => {
    const { fetchImpl, calls } = upstash([1, 1])
    const ok = await call('ad', request('POST', { event: 'football' }), fetchImpl)
    expect(ok.statusCode).toBe(200)
    expect(calls[0]).toEqual([
      ['HINCRBY', `ads:${lagosDay(NOW)}`, 'football', '1'],
      ['EXPIRE', `ads:${lagosDay(NOW)}`, String(8 * 24 * 60 * 60)],
    ])
    expect(lagosDay(Date.UTC(2026, 9, 27, 22, 59))).toBe('2026-10-27')
    expect(lagosDay(Date.UTC(2026, 9, 27, 23))).toBe('2026-10-28')
  })

  it('refuses anything else', async () => {
    const { fetchImpl, calls } = upstash([1, 1])
    expect((await call('ad', request('POST', { event: 'popunder' }), fetchImpl)).statusCode).toBe(400)
    expect((await call('ad', request('POST', '{oops'), fetchImpl)).statusCode).toBe(400)
    expect((await call('ad', request('GET'), fetchImpl)).statusCode).toBe(405)
    expect(calls).toHaveLength(0)
  })
})

describe('the count', () => {
  const at = (seconds: number) => String(NOW - seconds * 1000)

  it('counts each visitor once, by their latest heartbeat, and lists the top titles', async () => {
    const { fetchImpl, calls } = upstash([
      0,
      [
        'watch|movie:550|aaaaaaaaaaaaaaaa', at(90),
        'browse||aaaaaaaaaaaaaaaa', at(10), // stopped watching: now browsing
        'watch|tv:1399|bbbbbbbbbbbbbbbb', at(30),
        'watch|tv:1399|cccccccccccccccc', at(20),
        'watch|match:123|dddddddddddddddd', at(5),
        'browse|match:123|eeeeeeeeeeeeeeee', at(50),
        'browse||ffffffffffffffff', at(100),
      ],
      ['card', '5', 'cooldown', '2', 'play', '1', 'bogus', '9'],
    ])
    expect(await countLive(ENV, NOW, fetchImpl)).toEqual({
      watching: 3,
      browsing: 3,
      top: [
        { item: 'tv:1399', viewers: 2 },
        { item: 'match:123', viewers: 1 },
      ],
      ads: {
        card: 5, play: 1, football: 0, search: 0, list: 0, episode: 0, server: 0, cooldown: 2, cap: 0, upsell: 0,
        'multitag-302667': 0, 'multitag-302667-blocked': 0, 'multitag-306795': 0, 'multitag-306795-blocked': 0,
        'welcome-shown': 0, 'welcome-signup': 0, 'welcome-login': 0, 'welcome-close': 0,
        'tour-shown': 0, 'tour-done': 0, 'tour-skip': 0, 'tour-replay': 0, 'tour-signup': 0,
        'explore-movies': 0, 'explore-series': 0, 'explore-dramas': 0, 'explore-football': 0, 'explore-anime': 0, 'explore-kdrama': 0, 'explore-nollywood': 0,
        'nexloft-shown': 0, 'nexloft-close': 0, 'nexloft-talk-footer': 0, 'nexloft-talk-spotlight': 0, 'nexloft-site-footer': 0, 'nexloft-email': 0,
        'referral-popup-shown': 0, 'referral-popup-learn': 0, 'referral-popup-never': 0, 'referral-popup-close': 0,
      },
      adTestStartedAt: null,
      players: {
        calls: 0,
        nextstream: { load: 0, nostart: 0, fallback: 0, limited: 0 },
        embedmaster: { load: 0, nostart: 0, fallback: 0, limited: 0 },
      },
      key: { issued: null, expiresAt: null, okAt: null, rejectedAt: null },
      problems: { totals: { slow: 0, stall: 0 }, breakdown: {}, titles: [], recent: [] },
    })
    expect(calls[0]).toEqual([
      ['ZREMRANGEBYSCORE', 'live:now', '-inf', `(${NOW - WINDOW_MS}`],
      ['ZRANGE', 'live:now', String(NOW - WINDOW_MS), '+inf', 'BYSCORE', 'WITHSCORES'],
      ['HGETALL', `ads:${lagosDay(NOW)}`],
      ['HGETALL', `players:${lagosDay(NOW)}`],
      ['HGETALL', 'codespecter:key'],
      ['GET', 'ads:test:306795'],
      ['HGETALL', `problems:${lagosDay(NOW)}`],
      ['ZRANGE', `problems:titles:slow:${lagosDay(NOW)}`, '0', '29', 'REV', 'WITHSCORES'],
      ['ZRANGE', `problems:titles:stall:${lagosDay(NOW)}`, '0', '29', 'REV', 'WITHSCORES'],
      ['LRANGE', 'problems:recent', '0', '29'],
    ])
  })

  it('logs a slow start or a stall: by server, device and in-player source, by title, and among the recent ones', async () => {
    const { fetchImpl, calls } = upstash([1, 1, 1, 1, '1', 1, 1, 'OK', 1])
    const report = { kind: 'stall', item: 'tv:1399', ep: 's1e3', server: 'embedmaster', source: 'MovieJoy', device: 'iphone' }
    expect((await call('problem', request('POST', report), fetchImpl)).statusCode).toBe(200)
    const day = lagosDay(NOW)
    expect(calls[0]).toEqual([
      ['HINCRBY', `problems:${day}`, 'stall:server:embedmaster', '1'],
      ['HINCRBY', `problems:${day}`, 'stall:device:iphone', '1'],
      ['HINCRBY', `problems:${day}`, 'stall:source:MovieJoy', '1'],
      ['EXPIRE', `problems:${day}`, String(8 * 24 * 60 * 60)],
      ['ZINCRBY', `problems:titles:stall:${day}`, '1', 'tv:1399'],
      ['EXPIRE', `problems:titles:stall:${day}`, String(8 * 24 * 60 * 60)],
      ['LPUSH', 'problems:recent', JSON.stringify({ at: NOW, ...report })],
      ['LTRIM', 'problems:recent', '0', '29'],
      ['EXPIRE', 'problems:recent', String(8 * 24 * 60 * 60)],
    ])

    // Only known values: anything else is refused, and an odd source or episode is left out.
    for (const bad of [
      { ...report, kind: 'crash' },
      { ...report, item: 'movie:<script>' },
      { ...report, server: 'other' },
      { ...report, device: 'fridge' },
      { ...report, item: undefined },
    ]) {
      const refused = upstash()
      expect((await call('problem', request('POST', bad), refused.fetchImpl)).statusCode).toBe(400)
      expect(refused.calls).toEqual([])
    }
    const odd = upstash([1, 1, 1, '1', 1, 1, 'OK', 1])
    expect((await call('problem', request('POST', { ...report, source: '<b>x</b>', ep: 'S1 E3', kind: 'slow' }), odd.fetchImpl)).statusCode).toBe(200)
    expect(odd.calls[0].map((c) => c[2])).not.toContain('slow:source:<b>x</b>')
    expect(JSON.parse(odd.calls[0].find((c) => c[0] === 'LPUSH')![2])).toMatchObject({ ep: null, source: null })
    expect((await call('problem', request('GET'), upstash().fetchImpl)).statusCode).toBe(405)
  })

  it('shows today\'s problems on /admin/live: totals, the worst titles, and the latest', async () => {
    const recent = [
      JSON.stringify({ at: NOW - 1000, kind: 'slow', item: 'movie:550', ep: null, server: 'nextstream', source: null, device: 'android' }),
      JSON.stringify({ at: NOW - 5000, kind: 'stall', item: 'tv:1399', ep: 's1e3', server: 'embedmaster', source: 'VidStore', device: 'desktop' }),
      'not json',
    ]
    const { fetchImpl } = upstash([
      0, [], [], [], [], null,
      ['slow:server:nextstream', '4', 'slow:server:embedmaster', '1', 'stall:server:embedmaster', '2', 'slow:device:android', '3'],
      ['movie:550', '3', 'tv:1399', '2'],
      ['tv:1399', '2'],
      recent,
    ])
    const count = await countLive(ENV, NOW, fetchImpl)
    expect(count?.problems.totals).toEqual({ slow: 5, stall: 2 })
    expect(count?.problems.breakdown).toMatchObject({ 'slow:device:android': 3 })
    expect(count?.problems.titles).toEqual([
      { item: 'tv:1399', slow: 2, stall: 2 },
      { item: 'movie:550', slow: 3, stall: 0 },
    ])
    expect(count?.problems.recent).toHaveLength(2)
    expect(count?.problems.recent[1]).toMatchObject({ kind: 'stall', item: 'tv:1399', source: 'VidStore', at: NOW - 5000 })
  })

  it('counts the new triggers and the "Too many ads?" banner', async () => {
    for (const event of ['list', 'episode', 'server', 'upsell']) {
      const { fetchImpl, calls } = upstash([1, 1])
      expect((await call('ad', request('POST', { event }), fetchImpl)).statusCode).toBe(200)
      expect(calls[0][0]).toEqual(['HINCRBY', `ads:${lagosDay(NOW)}`, event, '1'])
    }
  })

  it('counts the Multitags by zone, and marks when the second one first loaded', async () => {
    const { fetchImpl, calls } = upstash([1, 1, 'OK'])
    expect((await call('ad', request('POST', { event: 'multitag-306795' }), fetchImpl)).statusCode).toBe(200)
    expect(calls[0]).toEqual([
      ['HINCRBY', `ads:${lagosDay(NOW)}`, 'multitag-306795', '1'],
      ['EXPIRE', `ads:${lagosDay(NOW)}`, String(8 * 24 * 60 * 60)],
      ['SET', 'ads:test:306795', String(NOW), 'NX'],
    ])
    const counted = upstash([0, [], ['multitag-302667', '40', 'multitag-306795', '38', 'multitag-306795-blocked', '2'], [], [], String(NOW)])
    const count = await countLive(ENV, NOW, counted.fetchImpl)
    expect(count?.ads).toMatchObject({ 'multitag-302667': 40, 'multitag-306795': 38, 'multitag-306795-blocked': 2 })
    expect(count?.adTestStartedAt).toBe(NOW)
  })

  it('counts each server\'s loads, no-starts, switches and limit messages, and our key\'s calls and status', async () => {
    const { fetchImpl } = upstash([
      0,
      [],
      [],
      ['nextstream:load', '7', 'nextstream:calls', '6', 'embedmaster:nostart', '3', 'embedmaster:fallback', '2', 'nextstream:limited', '1'],
      ['ok', '1000', 'rejected', '2000'],
    ])
    const count = await countLive({ ...ENV, keyIssued: '2026-11-01' }, NOW, fetchImpl)
    expect(count?.players).toEqual({
      calls: 6,
      nextstream: { load: 7, nostart: 0, fallback: 0, limited: 1 },
      embedmaster: { load: 0, nostart: 3, fallback: 2, limited: 0 },
    })
    expect(count?.key).toEqual({ issued: '2026-11-01', expiresAt: Date.parse('2026-12-01T00:00:00Z'), okAt: 1000, rejectedAt: 2000 })
  })

  it('takes player reports from the site, and nothing else', async () => {
    const { fetchImpl, calls } = upstash([1, 1])
    expect((await call('player', request('POST', { server: 'embedmaster', event: 'nostart' }), fetchImpl)).statusCode).toBe(200)
    expect(calls[0]).toEqual([
      ['HINCRBY', `players:${lagosDay(NOW)}`, 'embedmaster:nostart', '1'],
      ['EXPIRE', `players:${lagosDay(NOW)}`, String(8 * 24 * 60 * 60)],
    ])
    expect((await call('player', request('POST', { server: 'other', event: 'load' }), fetchImpl)).statusCode).toBe(400)
    expect((await call('player', request('POST', { server: 'nextstream', event: 'calls' }), fetchImpl)).statusCode).toBe(400)
    expect((await call('player', request('GET'), fetchImpl)).statusCode).toBe(405)
  })

  it('keeps the top five', async () => {
    const flat = Array.from({ length: 7 }, (_, i) => [`watch|movie:${i + 1}|sid${String(i).padStart(14, '0')}`, at(i)]).flat()
    const { fetchImpl } = upstash([0, flat])
    expect((await countLive(ENV, NOW, fetchImpl))?.top).toHaveLength(5)
  })

  it('is only for the admin', async () => {
    const { fetchImpl } = upstash([0, []])
    expect((await call('count', request('GET'), fetchImpl)).statusCode).toBe(401)
    expect((await call('count', request('GET', undefined, 'Bearer wrong'), fetchImpl)).statusCode).toBe(401)
    const ok = await call('count', request('GET', undefined, 'Bearer open sesame'), fetchImpl)
    expect(ok.statusCode).toBe(200)
    expect(ok.json).toMatchObject({ watching: 0, browsing: 0, top: [], ads: { card: 0, play: 0, football: 0, search: 0, cooldown: 0, cap: 0 } })
    expect(ok.headers['cache-control']).toBe('no-store')
  })

  it('stays locked while ADMIN_PASSWORD is unset, and says when the store is missing', async () => {
    const { fetchImpl } = upstash([0, []])
    expect(isAdmin({ ...ENV, adminPassword: '' }, 'Bearer ')).toBe(false)
    expect((await call('count', request('GET', undefined, 'Bearer '), fetchImpl, { ...ENV, adminPassword: '' })).json).toEqual({ error: 'not-configured' })
    const noStore = await call('count', request('GET', undefined, 'Bearer open sesame'), fetchImpl, { ...ENV, redisUrl: '' })
    expect(noStore.statusCode).toBe(503)
    expect(noStore.json).toEqual({ error: 'no-store' })
  })

  it('reads the Vercel Marketplace or Upstash variable names', () => {
    expect(readLiveEnv({ KV_REST_API_URL: 'https://a.upstash.io/', KV_REST_API_TOKEN: 't', ADMIN_PASSWORD: 'p' })).toMatchObject({
      redisUrl: 'https://a.upstash.io',
      redisToken: 't',
      adminPassword: 'p',
      keyIssued: '',
    })
    expect(readLiveEnv({ UPSTASH_REDIS_REST_URL: 'https://b.upstash.io', UPSTASH_REDIS_REST_TOKEN: 'u' })).toMatchObject({
      redisUrl: 'https://b.upstash.io',
      redisToken: 'u',
    })
  })
})
