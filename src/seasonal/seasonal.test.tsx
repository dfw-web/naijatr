import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The account module, faked: who is signed in, and their token.
const account = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  const fake = {
    user: null as { id: string; email: string; passwordSet: boolean } | null,
    status: 'signedOut' as string,
    signIn(id: string) {
      fake.user = { id, email: '', passwordSet: true }
      fake.status = 'signedIn'
      listeners.forEach((l) => l())
    },
    signOut() {
      fake.user = null
      fake.status = 'signedOut'
      listeners.forEach((l) => l())
    },
    listeners,
  }
  return fake
})
vi.mock('../account/account', () => ({
  accountUserNow: () => account.user,
  accountStatusNow: () => account.status,
  onAccountChange: (listener: () => void) => {
    account.listeners.add(listener)
    return () => account.listeners.delete(listener)
  },
  accessToken: async () => (account.user ? `token-${account.user.id}` : null),
}))

import { christmasDeps, PREVIEW_FLAG_KEY, resetSeasonal, seasonalFor, seasonalNow, startSeasonal } from './seasonal'
import { flakeBudget, PreviewBadge, provideDeps, SeasonalBanner } from './christmas'

provideDeps(christmasDeps)
import { christmasMix } from './ChristmasRowSlot'
import type { MediaItem } from '../types/media'

const wat = (local: string) => Date.parse(`${local}+01:00`)
const BEFORE = wat('2026-11-29T20:00:00')

/** The server: only "owner" gets the preview, with the simulator's choice. */
function server(simulate: string | null = null) {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    const auth = (init!.headers as Record<string, string>).Authorization
    return new Response(JSON.stringify(auth === 'Bearer token-owner' ? { preview: true, simulate } : { preview: false }))
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>
}

const flush = () => act(async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
})

let clock = BEFORE
const load = vi.fn(async () => () => undefined)

beforeEach(() => {
  clock = BEFORE
  load.mockClear()
  account.signOut()
  localStorage.clear()
})
afterEach(() => {
  resetSeasonal()
  vi.useRealTimers()
})

const start = (fetchImpl = server()) => startSeasonal({ now: () => clock, mode: 'auto', fetchImpl, load })

describe('who gets the Christmas theme', () => {
  it('signed-out visitors: not before 1 Dec, then on from 00:00 WAT, without loading anything before', async () => {
    start()
    await flush()
    expect(seasonalNow().active).toBe(false)
    expect(document.documentElement).not.toHaveClass('xmas')
    expect(load).not.toHaveBeenCalled()
    resetSeasonal()
    clock = wat('2026-12-01T00:00:00')
    start()
    await flush()
    expect(seasonalNow()).toMatchObject({ active: true, day: '2026-12-01', preview: false })
    expect(document.documentElement).toHaveClass('xmas')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('switches itself on at Lagos midnight in an open tab, and off after 6 Jan', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    clock = wat('2026-11-30T23:59:00')
    start()
    expect(seasonalNow().active).toBe(false)
    clock = wat('2026-12-01T00:00:02')
    vi.advanceTimersByTime(62_000)
    expect(seasonalNow().active).toBe(true)
    clock = wat('2027-01-07T00:00:02')
    vi.advanceTimersByTime(24 * 60 * 60_000)
    expect(seasonalNow().active).toBe(false)
    expect(document.documentElement).not.toHaveClass('xmas')
  })

  it('the owner’s account sees it now, with the preview badge; other accounts don’t', async () => {
    const fetchImpl = server()
    start(fetchImpl)
    account.signIn('someone')
    await flush()
    expect(seasonalNow().active).toBe(false)
    expect(localStorage.getItem(PREVIEW_FLAG_KEY)).toBeNull()
    account.signOut()
    account.signIn('owner')
    await flush()
    expect(seasonalNow()).toMatchObject({ active: true, preview: true, day: '2026-12-01' })
    expect(localStorage.getItem(PREVIEW_FLAG_KEY)).toBe('1')
    render(<PreviewBadge />)
    expect(screen.getByText('🎄 Preview mode')).toBeInTheDocument()
    // Signing out takes it away.
    account.signOut()
    await flush()
    expect(seasonalNow().active).toBe(false)
    expect(localStorage.getItem(PREVIEW_FLAG_KEY)).toBeNull()
  })

  it('asks the server about another account once a day only', async () => {
    const fetchImpl = server()
    start(fetchImpl)
    account.signIn('someone')
    await flush()
    resetSeasonal()
    start(fetchImpl)
    account.signIn('someone')
    await flush()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('no badge for the owner once the season has started for everyone', () => {
    expect(seasonalFor('2026-12-10', 'auto', { simulate: null })).toEqual({ active: true, day: '2026-12-10', preview: false, simulate: null })
  })

  it('SEASONAL_THEME=off: off for everyone, the owner too', () => {
    expect(seasonalFor('2026-12-25', 'off', { simulate: null }).active).toBe(false)
    expect(seasonalFor('2026-07-01', 'on', null).active).toBe(true)
  })
})

describe('the date simulator (owner only) and the banner', () => {
  const cases: [string | null, string | null][] = [
    ['dec1', 'Happy New Month! December is here.'],
    ['dec25', 'Merry Christmas from NAIJA TR!'],
    ['dec31', 'Thank you for watching with us in 2026'],
    ['jan1', 'Happy New Year 2027 from NAIJA TR!'],
    [null, 'Happy New Month! December is here.'],
  ]
  it.each(cases)('pretend %s: the right banner', async (simulate, text) => {
    start(server(simulate))
    account.signIn('owner')
    await flush()
    expect(seasonalNow().active).toBe(true)
    render(<SeasonalBanner now={() => clock} />)
    expect(screen.getByRole('status')).toHaveTextContent(text!)
  })

  it('"Normal day": the normal theme, no banner', async () => {
    start(server('normal'))
    account.signIn('owner')
    await flush()
    expect(seasonalNow().active).toBe(false)
    expect(localStorage.getItem(PREVIEW_FLAG_KEY)).toBeNull()
  })

  it('a simulated date changes nothing for other accounts', async () => {
    start(server('dec25'))
    account.signIn('someone')
    await flush()
    expect(seasonalNow().active).toBe(false)
  })

  it('shows once a day, and its ✕ closes it', async () => {
    clock = wat('2026-12-25T09:00:00')
    start()
    const first = render(<SeasonalBanner now={() => clock} />)
    expect(screen.getByRole('status')).toHaveTextContent('Merry Christmas')
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    first.unmount()
    // Later the same day: not again.
    render(<SeasonalBanner now={() => clock} />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('never shows over a player', () => {
    clock = wat('2026-12-25T09:00:00')
    start()
    const player = document.createElement('video')
    document.body.appendChild(player)
    render(<SeasonalBanner now={() => clock} />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    player.remove()
  })
})

describe('the snow', () => {
  it('40 flakes on a computer, 20 on a phone, fewer or none on weak devices', () => {
    const base = { tv: false, reducedMotion: false, mobile: false, cores: 8, memory: 8, path: '/' }
    expect(flakeBudget(base)).toBe(40)
    expect(flakeBudget({ ...base, mobile: true })).toBe(20)
    expect(flakeBudget({ ...base, cores: 4 })).toBe(20)
    expect(flakeBudget({ ...base, mobile: true, memory: 2 })).toBe(10)
    expect(flakeBudget({ ...base, cores: 2 })).toBe(0)
  })

  it('none with reduced motion, on a TV, or on the football pages', () => {
    const base = { tv: false, reducedMotion: false, mobile: false, cores: 8, memory: 8, path: '/' }
    expect(flakeBudget({ ...base, reducedMotion: true })).toBe(0)
    expect(flakeBudget({ ...base, tv: true })).toBe(0)
    expect(flakeBudget({ ...base, path: '/football/match/1' })).toBe(0)
    expect(flakeBudget({ ...base, path: '/football' })).toBe(0)
  })
})

describe('the Christmas row', () => {
  const item = (id: string): MediaItem => ({
    id,
    type: 'movie',
    title: id,
    year: 2020,
    releaseDate: null,
    genres: [],
    score: 7,
    voteCount: 100,
    popularity: 1,
    description: '',
    poster: null,
    backdrop: null,
  })

  it('puts family films first, then the other films, then series and specials, each once', () => {
    const mix = christmasMix([item('home-alone'), item('elf')], [item('elf'), item('die-hard')], [item('xmas-special')])
    expect(mix.map((i) => i.id)).toEqual(['home-alone', 'elf', 'die-hard', 'xmas-special'])
  })
})
