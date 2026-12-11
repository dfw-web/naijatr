import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetAccount, setAccountForTests } from '../account/account'
import { adsAllowedNow, resetAdGate } from '../ads/adGate'
import { NO_AD_ATTR } from '../ads/authGuard'
import { resetReferralStatus, type ReferralStatus } from '../referral/status'
import { WelcomePopupHost } from './WelcomePopup'
import { resetWelcomePopup, replayTour, startWelcomePopup, WELCOME_TIMING } from './welcomeStore'
import { goFromTour, setTourNavigator, TOUR_ADS_AFTER_MS, tourSeen } from './tourStore'
import { NEW_BADGE_DAYS, resetNewBadges, showNewBadges } from './newBadge'

const status: ReferralStatus = { goal: 5, signedIn: false, adFree: false, premium: false, promo: null, trial: null, serverNow: Date.now() }
const timing = { ...WELCOME_TIMING }
let beacons: string[] = []

beforeEach(() => {
  WELCOME_TIMING.delayMs = 10
  WELCOME_TIMING.pollMs = 10
  WELCOME_TIMING.adsAfterMs = 60
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no network in tests'))))
  beacons = []
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: vi.fn((_url: string, body: Blob) => {
      void body.text().then((text) => beacons.push((JSON.parse(text) as { event: string }).event))
      return true
    }),
  })
  setAccountForTests({ status: 'signedOut', user: null })
  resetReferralStatus(status)
})
afterEach(() => {
  Object.assign(WELCOME_TIMING, timing)
  resetWelcomePopup()
  resetAdGate()
  resetAccount()
  resetReferralStatus()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))))

/** A page load: the welcome logic starts as in main.tsx. Returns whichever dialog shows. */
async function pageLoad() {
  const view = render(<WelcomePopupHost />)
  act(() => startWelcomePopup())
  const dialog = await screen.findByRole('dialog')
  return { view, dialog }
}

describe('the first-visit tour', () => {
  it('shows on a first visit in the welcome popup’s place, with no ads until 3 s after it closes', async () => {
    expect(tourSeen()).toBe(false)
    const { dialog } = await pageLoad()
    expect(dialog).toHaveAccessibleName('Welcome to NAIJA TR')
    expect(screen.queryByText('🎬 Create your free NAIJA TR account')).toBeNull()
    expect(tourSeen()).toBe(true)
    expect(adsAllowedNow()).toBe(false)
    // Easy to leave: Skip and ✕ right there.
    expect(within(dialog).getByRole('button', { name: 'Skip' })).toBeVisible()
    expect(within(dialog).getByRole('button', { name: 'Close the tour' })).toBeVisible()
    // Everything in it is data-no-ad.
    for (const el of [dialog, ...dialog.querySelectorAll('button, section, p, h2')]) expect(el).toHaveAttribute(NO_AD_ATTR)

    vi.useFakeTimers()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Skip' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(adsAllowedNow()).toBe(false)
    act(() => void vi.advanceTimersByTime(TOUR_ADS_AFTER_MS))
    expect(adsAllowedNow()).toBe(true)
    vi.useRealTimers()
    await flush()
    expect(beacons).toEqual(['tour-shown', 'tour-skip'])
  })

  it('the welcome popup comes on the next page load, never with the tour', async () => {
    const first = await pageLoad()
    fireEvent.click(within(first.dialog).getByRole('button', { name: 'Skip' }))
    first.view.unmount()
    resetWelcomePopup()
    resetAdGate()
    await pageLoad()
    expect(screen.getByRole('heading', { name: '🎬 Create your free NAIJA TR account' })).toBeInTheDocument()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  it('never shows to a signed-in account (and ads aren’t held for it)', async () => {
    setAccountForTests({ status: 'signedIn', user: { id: 'u1', email: 'a@b.c' } as never })
    render(<WelcomePopupHost />)
    act(() => startWelcomePopup())
    await new Promise((r) => setTimeout(r, 80))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(tourSeen()).toBe(false)
    expect(adsAllowedNow()).toBe(true)
  })

  it('signed out: first the welcome (no button), then the site, then Sign up with its button', async () => {
    const { dialog } = await pageLoad()
    const titles = ['Welcome to NAIJA TR', 'Movies & Series', 'Short Dramas', 'Live Football', 'Sign up free']
    const first = within(dialog).getByRole('group', { name: '1 of 5: Welcome to NAIJA TR' })
    expect(first).toHaveTextContent('Movies, series, short dramas and live football, all free. A free account saves what you watch.')
    expect(within(first).queryByRole('button')).toBeNull()
    for (const [i, title] of titles.entries()) {
      expect(within(dialog).getByRole('group', { name: `${i + 1} of 5: ${title}` })).toHaveAttribute('aria-hidden', 'false')
      if (i < 4) await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }))
    }
    const last = within(dialog).getByRole('group', { name: '5 of 5: Sign up free' })
    expect(last).toHaveTextContent('Save your progress and pick up where you stopped, on any device. Keep your favourites in My List.')
    // An auth button: /signup as a full page load, counted under the tour (profiles.signup_source).
    const signUp = within(last).getByRole('button', { name: 'Sign up free' })
    expect(signUp).toHaveAttribute('data-auth-page', 'signup')
    expect(signUp).toHaveAttribute('data-signup-source', 'tour')
    expect(within(dialog).getByRole('button', { name: 'Card 5: Sign up free' })).toHaveAttribute('aria-current', 'step')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Maybe later, start watching' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await flush()
    expect(beacons).toEqual(['tour-shown', 'tour-done'])
  })

  it('swipes between cards, and the dots jump to one', async () => {
    const { dialog } = await pageLoad()
    const card = dialog.querySelector('.tour__card')!
    fireEvent.pointerDown(card, { clientX: 300, clientY: 100 })
    fireEvent.pointerUp(card, { clientX: 200, clientY: 105 })
    expect(within(dialog).getByRole('button', { name: 'Card 2: Movies & Series' })).toHaveAttribute('aria-current', 'step')
    fireEvent.pointerDown(card, { clientX: 100, clientY: 100 })
    fireEvent.pointerUp(card, { clientX: 220, clientY: 100 })
    expect(within(dialog).getByRole('button', { name: 'Card 1: Welcome to NAIJA TR' })).toHaveAttribute('aria-current', 'step')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Card 4: Live Football' }))
    expect(within(dialog).getByRole('group', { name: '4 of 5: Live Football' })).toHaveAttribute('aria-hidden', 'false')
  })

  it.each([
    ['✕', (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole('button', { name: 'Close the tour' }))],
    ['a tap outside', (dialog: HTMLElement) => fireEvent.click(dialog)],
    ['Esc', () => fireEvent.keyDown(document, { key: 'Escape' })],
  ])('closes with %s, counted as skipped', async (_how, close) => {
    const { dialog } = await pageLoad()
    close(dialog)
    expect(screen.queryByRole('dialog')).toBeNull()
    await flush()
    expect(beacons).toEqual(['tour-shown', 'tour-skip'])
  })

  it('“Take me there” on Movies & Series opens the Movies page in the app', async () => {
    const go = vi.fn(() => true)
    const unregister = setTourNavigator(go)
    const { dialog } = await pageLoad()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }))
    await userEvent.click(within(within(dialog).getByRole('group', { name: '2 of 5: Movies & Series' })).getByRole('button', { name: 'Take me there →' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith('movies'))
    await flush()
    expect(beacons).toEqual(['tour-shown', 'tour-done'])
    unregister()
  })

  it('a page a “Take me there” opened shows no welcome popup (the tour was just up)', async () => {
    // Its own page load: what goFromTour leaves for it.
    const unregister = setTourNavigator(() => false)
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    replayTour()
    goFromTour('dramas')
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/dramas'))
    vi.unstubAllGlobals()
    unregister()
    resetWelcomePopup()
    resetAdGate()
    localStorage.setItem('naijatr.tour.seen', '1')
    render(<WelcomePopupHost />)
    act(() => startWelcomePopup())
    await new Promise((r) => setTimeout(r, 80))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('“Take the tour” replays it for anyone, signed in too', async () => {
    setAccountForTests({ status: 'signedIn', user: { id: 'u1', email: 'a@b.c' } as never })
    render(<WelcomePopupHost />)
    act(() => replayTour())
    expect(screen.getByRole('dialog', { name: 'Welcome to NAIJA TR' })).toBeInTheDocument()
    // Signed in: the four cards about the site, no sign-up.
    expect(screen.getAllByRole('group', { hidden: true }).map((g) => g.getAttribute('aria-label'))).toEqual([
      '1 of 4: Movies & Series', '2 of 4: Short Dramas', '3 of 4: Live Football', '4 of 4: Your stuff',
    ])
    expect(screen.queryByRole('button', { name: 'Sign up free' })).toBeNull()
    expect(adsAllowedNow()).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    await flush()
    expect(beacons).toEqual(['tour-replay', 'tour-skip'])
  })
})

describe('NEW badges', () => {
  it('show for a visitor’s first 14 days on this device', () => {
    resetNewBadges()
    const start = Date.UTC(2026, 10, 1)
    expect(showNewBadges(start)).toBe(true)
    expect(showNewBadges(start + (NEW_BADGE_DAYS - 1) * 86_400_000)).toBe(true)
    expect(showNewBadges(start + NEW_BADGE_DAYS * 86_400_000)).toBe(false)
  })
})
