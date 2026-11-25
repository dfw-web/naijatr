import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetAccount, setAccountForTests } from '../account/account'
import { STORAGE_KEY, tokenForTests } from '../account/client'
import { pageLoad } from '../account/pages'
import { adsAllowedNow, resetAdGate } from '../ads/adGate'
import { NO_AD_ATTR } from '../ads/authGuard'
import { ReferralNoticeHost, ReferralPage, ReferralPopupHost, InviteFriendsLink } from './Program'
import { referralPopupDue, REFERRAL_POPUP_TIMING, resetReferralPopup, startReferralPopup, useReferralPopupOpen } from './popupStore'
import { resetReferralStatus, type ReferralProgram, type ReferralStatus } from './status'


const LINK = 'https://www.naijatr.com/?ref=ABC234'

const program = (patch: Partial<ReferralProgram> = {}): ReferralProgram => ({
  eligible: true,
  completed: false,
  rewardDue: false,
  popupNever: false,
  goal: 5,
  counted: 0,
  joined: [],
  newJoins: [],
  link: LINK,
  premiumDays: 7,
  premiumUntil: null,
  ...patch,
})

const status = (referral: ReferralProgram | null, patch: Partial<ReferralStatus> = {}): ReferralStatus => ({
  goal: 5,
  signedIn: true,
  userId: 'u1',
  adFree: false,
  ownAdFree: false,
  premium: false,
  trialUntil: new Date(Date.now() - 86_400_000).toISOString(),
  serverNow: Date.now(),
  referral,
  ...patch,
})

let answer: ReferralStatus
let posts: { action: string; body: unknown }[]

beforeEach(() => {
  localStorage.clear()
  tokenForTests.value = 'token'
  posts = []
  answer = status(program())
  pageLoad.assign = vi.fn()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts.push({ action: String(url).replace('/api/referral/', ''), body: JSON.parse(String(init.body)) })
        return new Response('{"ok":true}')
      }
      return new Response(JSON.stringify(answer))
    }),
  )
  setAccountForTests({ status: 'signedIn', user: { id: 'u1', email: 'ada@gmail.com', passwordSet: true } })
})

afterEach(() => {
  tokenForTests.value = undefined
  resetReferralPopup()
  resetReferralStatus()
  resetAdGate()
  resetAccount()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  window.history.replaceState(null, '', '/')
})

function OpenProbe() {
  return <span data-testid="open">{String(useReferralPopupOpen())}</span>
}

/** A page load on a signed-in device: the popup's store starts, the hosts are on the page. */
async function pageLoadNow() {
  localStorage.setItem(STORAGE_KEY, '{}')
  resetReferralStatus()
  resetReferralPopup()
  vi.useFakeTimers({ shouldAdvanceTime: false })
  startReferralPopup()
  render(
    <>
      <OpenProbe />
      <ReferralPopupHost />
    </>,
  )
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const isOpen = () => screen.getByTestId('open').textContent === 'true'

describe('who sees the daily popup', () => {
  it('only an eligible account (trial ended), not "never", not shown today, not Premium', () => {
    expect(referralPopupDue(status(program()))).toBe(true)
    // Still in the trial, Premium, AD_FREE_EMAILS, never had a trial: the server says not eligible.
    expect(referralPopupDue(status(program({ eligible: false })))).toBe(false)
    expect(referralPopupDue(status(null))).toBe(false)
    expect(referralPopupDue(status(program({ popupNever: true })))).toBe(false)
    expect(referralPopupDue({ goal: 5, signedIn: false, adFree: false })).toBe(false)
  })
})

describe('the daily popup', () => {
  it('shows once a day, with no ad script until 3 s after it closes', async () => {
    await pageLoadNow()
    // Held from the start, before the server has even answered.
    expect(adsAllowedNow()).toBe(false)
    await wait(REFERRAL_POPUP_TIMING.afterSplashMs + 1000)
    expect(isOpen()).toBe(true)
    expect(screen.getByRole('dialog', { name: '😩 Ads are back…' })).toBeInTheDocument()
    expect(screen.getByText(/Invite 5 friends to NAIJA TR and get 7 days of 👑 Premium \(ad-free\) FREE\./)).toBeInTheDocument()
    // Everything in it is data-no-ad.
    for (const node of screen.getByRole('dialog').querySelectorAll('button, p, h2')) expect(node.closest(`[${NO_AD_ATTR}]`)).not.toBeNull()
    expect(adsAllowedNow()).toBe(false)

    await act(async () => screen.getByRole('button', { name: 'Close' }).click())
    expect(isOpen()).toBe(false)
    await wait(2900)
    expect(adsAllowedNow()).toBe(false)
    await wait(200)
    expect(adsAllowedNow()).toBe(true)

    // The next page load the same day: no popup, and ads aren't held at all.
    resetReferralPopup()
    startReferralPopup()
    expect(adsAllowedNow()).toBe(true)
    await wait(5000)
    expect(isOpen()).toBe(false)
  })

  it('shows the progress once friends have joined', async () => {
    answer = status(program({ counted: 2 }))
    await pageLoadNow()
    await wait(3000)
    expect(screen.getByText('2 of 5 friends joined')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2')
  })

  it('never for an account that can’t invite; ads go ahead as soon as the server says so', async () => {
    answer = status(program({ eligible: false, link: null }))
    await pageLoadNow()
    await wait(600)
    expect(adsAllowedNow()).toBe(true)
    await wait(5000)
    expect(isOpen()).toBe(false)
  })

  it('waits while another popup is open (splash, tour, welcome, Play popup, any dialog)', async () => {
    const other = document.createElement('div')
    other.setAttribute('role', 'dialog')
    document.body.append(other)
    await pageLoadNow()
    await wait(10_000)
    expect(isOpen()).toBe(false)
    other.remove()
    await wait(REFERRAL_POPUP_TIMING.afterBusyMs + 600)
    expect(isOpen()).toBe(true)
  })

  it('never over a video: that page load gives up (ads may load), the next one tries again', async () => {
    const player = document.createElement('div')
    player.className = 'dr-player'
    document.body.append(player)
    await pageLoadNow()
    await wait(3000)
    expect(isOpen()).toBe(false)
    expect(adsAllowedNow()).toBe(true)
    player.remove()
    resetReferralPopup()
    startReferralPopup()
    await wait(3000)
    expect(isOpen()).toBe(true)
  })

  it('"Learn more" opens /invite with a full page load', async () => {
    await pageLoadNow()
    await wait(3000)
    await act(async () => screen.getByRole('button', { name: 'Learn more' }).click())
    expect(pageLoad.assign).toHaveBeenCalledWith('/invite')
  })

  it('"Never show this again": saved on the account, and never again on any day', async () => {
    await pageLoadNow()
    await wait(3000)
    await act(async () => screen.getByRole('button', { name: 'Never show this again' }).click())
    await wait(10)
    expect(posts).toContainEqual({ action: 'popup-never', body: {} })
    await wait(REFERRAL_POPUP_TIMING.adsAfterMs + 100)
    // The next day (the server now says popupNever too).
    answer = status(program({ popupNever: true }))
    vi.setSystemTime(Date.now() + 86_400_000)
    resetReferralPopup()
    startReferralPopup()
    expect(adsAllowedNow()).toBe(true)
    await wait(5000)
    expect(isOpen()).toBe(false)
  })
})

describe('/invite', () => {
  beforeEach(() => window.history.replaceState(null, '', '/invite'))

  it('the link, Copy link, sharing, progress, joined friends and the rules', async () => {
    answer = status(program({ counted: 2, joined: [{ name: 'j***@gmail.com', at: '' }, { name: 'b***@yahoo.com', at: '' }] }))
    resetReferralStatus(answer)
    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    render(<ReferralPage />)
    expect(screen.getByRole('heading', { name: 'Invite 5 friends, get 7 days of 👑 Premium free' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Your invite link' })).toHaveValue(LINK)
    await userEvent.click(screen.getByRole('button', { name: 'Copy link' }))
    expect(writeText).toHaveBeenCalledWith(LINK)
    const message = `I'm watching movies, series & live football on NAIJA TR 🎬⚽ Sign up free with my link and get 7 days ad-free 👑 ${LINK}`
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', `https://wa.me/?text=${encodeURIComponent(message)}`)
    expect(screen.getByRole('link', { name: 'Telegram' }).getAttribute('href')).toContain(`url=${encodeURIComponent(LINK)}`)
    expect(screen.getByRole('link', { name: 'X' }).getAttribute('href')).toContain('https://x.com/intent/post?text=')
    expect(screen.getByRole('button', { name: 'More' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '2 of 5 friends joined' })).toBeInTheDocument()
    expect(document.querySelectorAll('.ref-circles__circle--on')).toHaveLength(2)
    expect(screen.getByText('✅ j***@gmail.com')).toBeInTheDocument()
    expect(screen.getByText('Your friend signs up and confirms their email.')).toBeInTheDocument()
    expect(screen.getByText('One-time reward per account.')).toBeInTheDocument()
    expect(pageLoad.assign).not.toHaveBeenCalled()
  })

  it('anyone who can’t use it goes to the home page', async () => {
    resetReferralStatus(status(program({ eligible: false, link: null })))
    render(<ReferralPage />)
    expect(pageLoad.assign).toHaveBeenCalledWith('/')
  })

  it('signed out: the home page', () => {
    setAccountForTests({ status: 'signedOut' })
    render(<ReferralPage />)
    expect(pageLoad.assign).toHaveBeenCalledWith('/')
  })

  it('after the reward: "You did it!" once, then the page and the links are gone', async () => {
    resetReferralStatus(status(program({ eligible: false, completed: true, rewardDue: true, counted: 5 })))
    const { unmount } = render(<ReferralPage />)
    expect(screen.getByRole('heading', { name: '🎉 You did it! Enjoy 7 days of 👑 Premium' })).toBeInTheDocument()
    await vi.waitFor(() => expect(posts).toContainEqual({ action: 'reward-seen', body: {} }))
    unmount()
    // Next visit: the server says it's seen.
    resetReferralStatus(status(program({ eligible: false, completed: true, rewardDue: false, link: null })))
    render(<ReferralPage />)
    expect(pageLoad.assign).toHaveBeenCalledWith('/')
  })
})

describe('the "Invite friends" link', () => {
  it('only for eligible accounts', () => {
    resetReferralStatus(status(program()))
    const { unmount } = render(<InviteFriendsLink className="x" />)
    expect(screen.getByRole('link', { name: 'Invite friends' })).toHaveAttribute('href', '/invite')
    unmount()
    for (const referral of [program({ eligible: false }), program({ eligible: false, completed: true }), null]) {
      resetReferralStatus(status(referral))
      const { unmount: off } = render(<InviteFriendsLink className="x" />)
      expect(screen.queryByRole('link', { name: 'Invite friends' })).not.toBeInTheDocument()
      off()
    }
  })
})

describe('notifications', () => {
  it('"🎉 j*** joined with your link! 3 of 5" once', async () => {
    localStorage.setItem(STORAGE_KEY, '{}')
    resetReferralStatus(status(program({ counted: 3, newJoins: [{ name: 'j***@gmail.com', at: '' }] })))
    render(<ReferralNoticeHost />)
    expect(screen.getByRole('status')).toHaveTextContent('🎉 j*** joined with your link! 3 of 5')
    await vi.waitFor(() => expect(posts).toContainEqual({ action: 'seen', body: { counted: 3 } }))
  })

  it('at 5: "👑 You unlocked 7 days of Premium!"', async () => {
    localStorage.setItem(STORAGE_KEY, '{}')
    resetReferralStatus(status(program({ eligible: false, completed: true, rewardDue: true, counted: 5, premiumUntil: '2026-12-03T12:00:00.000Z' })))
    render(<ReferralNoticeHost />)
    expect(screen.getByRole('dialog', { name: '👑 You unlocked 7 days of Premium!' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Enjoy 🍿' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await vi.waitFor(() => expect(posts).toContainEqual({ action: 'reward-seen', body: {} }))
  })
})
