import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import { resetAdBreaks } from '../ads/adBreakStore'
import { adClock, lagosDay, resetAdManager } from '../ads/adManager'
import { adTiming } from '../ads/directLink'
import { AD_RULES, AD_SECTIONS } from '../config/ads'
import { GREETINGS } from '../config/greetings'
import { resetGate } from '../gate/gateStore'
import { resetContinueWatching } from '../utils/continueWatching'
import { resetLiveHeartbeat } from '../live/heartbeat'
import { resetInstallApp } from '../installAppStore'
import { resetTvAdBreaks } from '../tv/tvAdBreakStore'
import { resetReferralStatus } from '../referral/status'
import { PROMO_DAY_KEY } from '../referral/copy'
import { resetTour } from '../promo/tourStore'
import { resetNewBadges } from '../promo/newBadge'

// findBy… waits up to 3 s (1 s by default): whole-page tests (App.test.tsx) run slowly when every file runs in parallel.
configure({ asyncUtilTimeout: 3000 })
import { installAuthGuard, resetAuthGuard } from '../ads/authGuard'
import { pageLoad } from '../account/pages'

// Full page loads (auth pages, back from them): jsdom can't navigate, so they're recorded (pageLoad.assign).
const realAssign = pageLoad.assign
pageLoad.assign = vi.fn()
void realAssign
// The window guard for auth taps, as main.tsx installs it. Tests start "after the first tap" (ads may load).
installAuthGuard()
resetAuthGuard({ interacted: true })

const SHIPPED_AD_RULES = { ...AD_RULES, triggers: { ...AD_RULES.triggers } }

// The one-time "ads are back" card counts as seen, except in its own tests (AdsBackNotice.test.tsx).
// Same for the seasonal greetings, so a test run on their dates isn't affected (except Greeting.test.tsx).
beforeEach(() => {
  window.localStorage.setItem('naijatr.ads.backNotice', '1')
  for (const greeting of GREETINGS) window.localStorage.setItem(`naijatr.greeting.${greeting.id}`, '1')
  // Same for the daily "Go ad-free" popup (except in referral.test.tsx).
  window.localStorage.setItem(PROMO_DAY_KEY, lagosDay(Date.now()))
})

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
  window.localStorage.clear()
  window.sessionStorage.clear()
  resetTour()
  resetNewBadges()
  resetAdBreaks()
  resetAdManager()
  adClock.now = () => Date.now()
  resetTvAdBreaks()
  resetGate()
  resetContinueWatching()
  resetLiveHeartbeat()
  resetInstallApp()
  resetReferralStatus()
  resetAuthGuard({ interacted: true })
  vi.mocked(pageLoad.assign).mockClear()
  document.cookie = 'naijatr_gate_joined=; Path=/; Max-Age=0'
  document.cookie = 'naijatr_ref=; Path=/; Max-Age=0'
  document.documentElement.classList.remove('tv-mode')
  adTiming.blockCheckMs = Infinity
  // Back to the shipped ad settings (src/config/ads.ts): both sections, 20 seconds apart, 30 a day.
  AD_SECTIONS.movies = true
  Object.assign(AD_RULES, SHIPPED_AD_RULES, { triggers: { ...SHIPPED_AD_RULES.triggers } })
  vi.mocked(HTMLAnchorElement.prototype.click).mockClear()
})

// No blocked-ad check unless a test asks for one (jsdom never loses focus).
adTiming.blockCheckMs = Infinity
// Ads open by clicking a hidden link, which jsdom can't follow: record it instead (see adLinkClicks).
const anchorClick = HTMLAnchorElement.prototype.click
vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
  if (this.dataset.adLink === undefined) anchorClick.call(this)
})

// jsdom does not implement layout or scrolling APIs; stub the ones the UI calls.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver
window.scrollTo = vi.fn() as unknown as typeof window.scrollTo
// jsdom has no window.open (the ad's fallback opener). Tests that check it stub their own.
window.open = vi.fn(() => null) as unknown as typeof window.open
Element.prototype.scrollIntoView = vi.fn()
Element.prototype.scrollBy = vi.fn() as unknown as typeof Element.prototype.scrollBy
