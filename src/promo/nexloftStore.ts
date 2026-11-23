import { useEffect, useState } from 'react'
import { isPlaybackOpen, overlaysOpen } from '../ads/adManager'
import { isDevHost } from '../ads/directLink'
import { trialPromptOpenNow } from './trialPrompt'
import { tourOpenNow } from './tourStore'
import { welcomePopupBusy } from './welcomeStore'

/**
 * "Built by Nexloft Digital": the footer band (Nexloft.tsx, every page but
 * /admin) and the one-time spotlight card (Nexloft.tsx).
 *
 * The spotlight: once per device, 20 s after the page loads or once the home
 * page is scrolled halfway, whichever comes first; it hides itself after 12 s.
 * Never with the splash, the tour, the welcome popup or the Play popup (nor
 * any other popup): it waits until they've closed + 5 s. Never over a video.
 *
 * /admin/live counts the shows and the taps (/api/live/ad).
 */

export const NEXLOFT_SITE = 'https://www.nexloftdigital.com.ng'
export const NEXLOFT_SITE_LABEL = 'www.nexloftdigital.com.ng'
export const NEXLOFT_EMAIL = 'hello@nexloftdigital.com.ng'

export type NexloftEvent =
  | 'nexloft-shown'
  | 'nexloft-close'
  | 'nexloft-talk-footer'
  | 'nexloft-talk-spotlight'
  | 'nexloft-site-footer'
  | 'nexloft-email'

/** Counts it on /admin/live. Never from a developer's machine. */
export function reportNexloft(event: NexloftEvent): void {
  if (isDevHost()) return
  try {
    navigator.sendBeacon?.('/api/live/ad', new Blob([JSON.stringify({ event })], { type: 'application/json' }))
  } catch {
    // Not counted.
  }
}

export const SPOTLIGHT_TIMING = {
  /** After the page loads. */
  delayMs: 20_000,
  /** Shown this long, then it hides itself. */
  hideMs: 12_000,
  /** After a popup (or the splash) closes. */
  afterBusyMs: 5000,
  pollMs: 500,
}
/** Or once this much of the home page has been scrolled. */
export const SPOTLIGHT_SCROLL_SHARE = 0.5
export const SPOTLIGHT_SEEN_KEY = 'naijatr.nexloft.seen'

export function spotlightSeen(): boolean {
  try {
    return localStorage.getItem(SPOTLIGHT_SEEN_KEY) !== null
  } catch {
    return false
  }
}
function markSeen() {
  try {
    localStorage.setItem(SPOTLIGHT_SEEN_KEY, String(Date.now()))
  } catch {
    // Private mode: it may show again next time.
  }
}

/** A video on screen: the movie player, the football stream, a short drama, or any video playing. */
export function videoOnScreen(): boolean {
  return (
    isPlaybackOpen() ||
    document.querySelector('.dr-player, .player--fs') !== null ||
    [...document.querySelectorAll('video')].some((video) => !video.paused)
  )
}

/** Something it must never show with: the splash, the tour, the welcome or Play popup, any other popup, a video. */
export function spotlightBlocked(): boolean {
  return (
    document.getElementById('nt-splash') !== null ||
    tourOpenNow() ||
    welcomePopupBusy() ||
    trialPromptOpenNow() ||
    overlaysOpen() > 0 ||
    videoOnScreen()
  )
}

/** The movie app's home page (/, no #/movies or #/series). */
const onHomePage = () => window.location.pathname === '/' && /^(#\/?)?$/.test(window.location.hash)

const scrolledShare = () => {
  const room = document.documentElement.scrollHeight - window.innerHeight
  return room > 0 ? window.scrollY / room : 0
}

export type SpotlightState = 'waiting' | 'shown' | 'gone'

/** When the spotlight shows and hides (the rules above). */
export function useSpotlight(): [SpotlightState, () => void] {
  const [state, setState] = useState<SpotlightState>(() => (spotlightSeen() ? 'gone' : 'waiting'))

  useEffect(() => {
    if (state !== 'waiting') return
    let scrolled = false
    let busyAt = -Infinity
    const onScroll = () => {
      if (onHomePage() && scrolledShare() >= SPOTLIGHT_SCROLL_SHARE) scrolled = true
    }
    const check = () => {
      if (spotlightBlocked()) {
        busyAt = Date.now()
        return
      }
      const due = scrolled || performance.now() >= SPOTLIGHT_TIMING.delayMs
      if (!due || Date.now() - busyAt < SPOTLIGHT_TIMING.afterBusyMs) return
      window.clearInterval(poll)
      // Another tab may have shown it meanwhile.
      if (spotlightSeen()) return setState('gone')
      markSeen()
      reportNexloft('nexloft-shown')
      setState('shown')
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    const poll = window.setInterval(check, SPOTLIGHT_TIMING.pollMs)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.clearInterval(poll)
    }
  }, [state])

  useEffect(() => {
    if (state !== 'shown') return
    const hide = window.setTimeout(() => setState('gone'), SPOTLIGHT_TIMING.hideMs)
    // A popup or a video comes up: it goes (it's had its one showing).
    const poll = window.setInterval(() => {
      if (spotlightBlocked()) setState('gone')
    }, SPOTLIGHT_TIMING.pollMs)
    return () => {
      window.clearTimeout(hide)
      window.clearInterval(poll)
    }
  }, [state])

  return [state, () => setState('gone')]
}

/** Test helper. */
export function resetSpotlight(): void {
  try {
    localStorage.removeItem(SPOTLIGHT_SEEN_KEY)
  } catch {
    // Fine.
  }
}
