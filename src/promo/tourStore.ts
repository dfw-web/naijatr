import { useSyncExternalStore } from 'react'
import { holdAds, releaseAds } from '../ads/adGate'
import { holdAdsThisTap } from '../ads/adManager'
import { isDevHost } from '../ads/directLink'

/**
 * The first-visit tour (Tour.tsx): four cards about what NAIJA TR has.
 *
 * - Shown once per device, to signed-out visitors, on their first ever page
 *   load (welcomeStore.ts decides, in place of the welcome popup: never both on
 *   one page load). The welcome popup comes on the next load.
 * - "Take the tour" (the menu, the footer) replays it for anyone, any time.
 * - Zero ads: no ad script is added while it's open, nor for 3 seconds after
 *   (src/ads/adGate.ts), and everything in it is data-no-ad.
 * - /admin/live counts it shown, completed and skipped (/api/live/ad).
 */

const SEEN_KEY = 'naijatr.tour.seen'
/** Set by "Take me there" for the page it opens: no welcome popup on that load (it would follow the tour at once). */
const NAV_KEY = 'naijatr.tour.nav'
export const TOUR_ADS_AFTER_MS = 3000

export type TourEvent = 'tour-shown' | 'tour-done' | 'tour-skip' | 'tour-replay'
export type TourSource = 'first' | 'replay'
/** How it closed: finished (the last card's button, or "Take me there"), or skipped (Skip, ✕, outside, Esc, Back). */
export type TourClose = 'done' | 'skip'

/** Counts it on /admin/live. Never from a developer's machine. */
export function reportSiteEvent(event: string): void {
  if (isDevHost()) return
  try {
    navigator.sendBeacon?.('/api/live/ad', new Blob([JSON.stringify({ event })], { type: 'application/json' }))
  } catch {
    // Not counted.
  }
}

const read = (storage: () => Storage, key: string): string | null => {
  try {
    return storage().getItem(key)
  } catch {
    return null
  }
}
const write = (storage: () => Storage, key: string, value: string | null) => {
  try {
    if (value === null) storage().removeItem(key)
    else storage().setItem(key, value)
  } catch {
    // Private mode: fine.
  }
}

/** This device has had the tour (shown once, whatever happened next). */
export const tourSeen = (): boolean => read(() => localStorage, SEEN_KEY) !== null

/** The page load a "Take me there" opened: true once (then forgotten). */
export function consumeTourNav(): boolean {
  const set = read(() => sessionStorage, NAV_KEY) !== null
  if (set) write(() => sessionStorage, NAV_KEY, null)
  return set
}

let open: TourSource | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())

/** Opens it. Ads wait until 3 seconds after it closes. */
export function openTour(source: TourSource): void {
  if (open) return
  holdAds()
  open = source
  if (source === 'first') write(() => localStorage, SEEN_KEY, String(Date.now()))
  reportSiteEvent(source === 'first' ? 'tour-shown' : 'tour-replay')
  emit()
}

/** Closes it, counted; ads may load 3 seconds later. */
export function closeTour(how: TourClose): void {
  if (!open) return
  holdAdsThisTap()
  open = null
  reportSiteEvent(how === 'done' ? 'tour-done' : 'tour-skip')
  emit()
  releaseAds(TOUR_ADS_AFTER_MS)
}

// ---- "Take me there" -------------------------------------------------------

/** Where the cards lead. `movies` stays in the movie app (no page load); the others are their own pages. */
export type TourTarget = 'movies' | 'dramas' | 'football' | 'my-list'
const HREFS: Record<TourTarget, string> = { movies: '/#/movies', dramas: '/dramas', football: '/football', 'my-list': '/my-list' }

let inApp: ((target: TourTarget) => boolean) | null = null
/** The movie app handles the targets it shows itself (App.tsx). Returns the unregister. */
export function setTourNavigator(fn: (target: TourTarget) => boolean): () => void {
  inApp = fn
  return () => {
    if (inApp === fn) inApp = null
  }
}

/** After the popup's own history entry is gone (useDismiss drops it just after closing), so Back works as expected. */
function afterHistorySettles(fn: () => void) {
  const started = Date.now()
  const check = () => {
    if (!window.history.state?.naijatrOverlay || Date.now() - started > 600) fn()
    else window.setTimeout(check, 20)
  }
  window.setTimeout(check, 0)
}

export function goFromTour(target: TourTarget): void {
  closeTour('done')
  afterHistorySettles(() => {
    if (inApp?.(target)) return
    write(() => sessionStorage, NAV_KEY, '1')
    window.location.assign(HREFS[target])
  })
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
/** Open right now (the Nexloft spotlight waits for it). */
export const tourOpenNow = (): boolean => open !== null
export const useTourOpen = () => useSyncExternalStore(subscribe, () => open, () => null)

/** Test helper. */
export function resetTour(): void {
  open = null
  write(() => localStorage, SEEN_KEY, null)
  write(() => sessionStorage, NAV_KEY, null)
  emit()
}
