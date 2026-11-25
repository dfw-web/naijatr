import { useSyncExternalStore } from 'react'
import { hasStoredSession } from '../account/client'
import { isNoAdScriptPath } from '../account/pages'
import { holdAds, releaseAds } from '../ads/adGate'
import { lagosDay, overlaysOpen } from '../ads/adManager'
import { isDevHost } from '../ads/directLink'
import { videoOnScreen } from '../promo/nexloftStore'
import { tourOpenNow } from '../promo/tourStore'
import { trialPromptOpenNow } from '../promo/trialPrompt'
import { welcomePopupBusy } from '../promo/welcomeStore'
import { isTvMode } from '../tv/tvMode'
import { isPremiumNow, promoOn, referralStatusNow, refreshReferralStatus, serverStatusKnown, serverTime, subscribeReferralStatus, type ReferralStatus } from './status'

/**
 * The referral program's daily popup, "😩 Ads are back…" (ReferralPopup.tsx).
 *
 * - Only for accounts that may use the program (a free account whose welcome
 *   trial has ended: status.referral.eligible), and not after "Never show
 *   this again" (kept on the account, server-side).
 * - Once a day (Lagos), on the first page load of the day that has a free
 *   moment for it: never with the splash, the tour, the welcome popup, the
 *   Play popup or any other popup, and never over a video. A page load where
 *   a video comes first gives up; the next one tries again.
 * - Zero ads: on a page load where it may show, no ad script is added from
 *   the start until 3 seconds after it closes (src/ads/adGate.ts, key
 *   "referral"); a load where it won't show lets them in once the server has
 *   said so. Everything in it is data-no-ad.
 * - /admin/live counts shows, "Learn more", "Never show this again" and ✕ (/api/live/ad).
 */

export type ReferralPopupEvent = 'referral-popup-shown' | 'referral-popup-learn' | 'referral-popup-never' | 'referral-popup-close'

export const REFERRAL_POPUP_TIMING = {
  /** After the splash has gone (the site shows first). */
  afterSplashMs: 1500,
  /** After another popup closes. */
  afterBusyMs: 1500,
  /** Ads wait this long after it closes. */
  adsAfterMs: 3000,
  /** The server's answer is awaited this long; then ads go ahead (it may still show, without holding them). */
  statusWaitMs: 8000,
  /** A page that's never free for it this long gives up (the next load tries again). */
  giveUpMs: 60_000,
  pollMs: 500,
}

/** "<userId>": the Lagos day it last showed, per account, on this device. */
const DAY_KEY = 'naijatr.referralPopup.day'
/** Accounts that said "Never show this again" (the server has it too). */
const NEVER_KEY = 'naijatr.referralPopup.never'
/** The last signed-in account on this device (status.ts keeps it). */
const CACHE_KEY = 'naijatr.adFree'

const readJson = <T,>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null
  } catch {
    return null
  }
}
const writeJson = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // This visit only.
  }
}

export function shownTodayFor(userId: string, now = serverTime()): boolean {
  return readJson<Record<string, string>>(DAY_KEY)?.[userId] === lagosDay(now)
}
function markShownToday(userId: string, now = serverTime()) {
  writeJson(DAY_KEY, { ...readJson<Record<string, string>>(DAY_KEY), [userId]: lagosDay(now) })
}
export const neverOnDevice = (userId: string) => (readJson<string[]>(NEVER_KEY) ?? []).includes(userId)
export function rememberNever(userId: string) {
  writeJson(NEVER_KEY, [...new Set([...(readJson<string[]>(NEVER_KEY) ?? []), userId])])
}

/** Counts it on /admin/live. Never from a developer's machine. */
export function reportReferralPopup(event: ReferralPopupEvent): void {
  if (isDevHost()) return
  try {
    navigator.sendBeacon?.('/api/live/ad', new Blob([JSON.stringify({ event })], { type: 'application/json' }))
  } catch {
    // Not counted.
  }
}

/** Due for this account now, by the server's answer: eligible, not "never", not shown today, not Premium, not the promo week. */
export function referralPopupDue(s: ReferralStatus | null, now = serverTime()): boolean {
  const program = s?.signedIn ? s.referral : null
  if (!program?.eligible || program.popupNever || !s?.userId) return false
  if (neverOnDevice(s.userId) || shownTodayFor(s.userId, now)) return false
  if (isPremiumNow() || promoOn(s.promo, now)) return false
  return true
}

/** Something it must never show with: the splash, the tour, the welcome or Play popup, any other popup or sheet, a video. */
export function referralPopupBlocked(): boolean {
  return (
    document.getElementById('nt-splash') !== null ||
    tourOpenNow() ||
    welcomePopupBusy() ||
    trialPromptOpenNow() ||
    overlaysOpen() > 0 ||
    document.querySelector('[role="dialog"], [aria-modal="true"]') !== null ||
    videoOnScreen()
  )
}

type Phase = 'idle' | 'waiting' | 'open' | 'done'
let phase: Phase = 'idle'
let holding = false
let poll: number | undefined
let statusTimer: number | undefined
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())

function letAdsIn(delayMs = 0) {
  if (!holding) return
  holding = false
  releaseAds(delayMs, 'referral')
}

function finish(delayMs = 0) {
  window.clearInterval(poll)
  window.clearTimeout(statusTimer)
  poll = undefined
  phase = 'done'
  letAdsIn(delayMs)
  emit()
}

/** Might it show on this page load? Then ads wait (before the server has even answered). */
function mayShowThisLoad(): boolean {
  if (!hasStoredSession() || isTvMode() || isNoAdScriptPath()) return false
  const last = readJson<{ userId?: string }>(CACHE_KEY)?.userId
  // The account seen last on this device: already shown today, or "never" → no wait at all.
  if (last && (shownTodayFor(last, Date.now()) || neverOnDevice(last))) return false
  return true
}

/** Call once when the app starts (main.tsx), right after the account starts. */
export function startReferralPopup(): void {
  if (phase !== 'idle') return
  if (!mayShowThisLoad()) {
    phase = 'done'
    return
  }
  phase = 'waiting'
  holding = true
  holdAds('referral')
  const started = Date.now()
  let busyAt = -Infinity
  let splashGoneAt: number | null = null
  // The server's answer is slow: ads go ahead; the popup may still come, but it holds nothing then.
  statusTimer = window.setTimeout(() => letAdsIn(), REFERRAL_POPUP_TIMING.statusWaitMs)
  void refreshReferralStatus()

  const check = () => {
    if (phase !== 'waiting') return
    if (!serverStatusKnown()) return
    const s = referralStatusNow()
    if (!referralPopupDue(s)) return finish()
    // A video first: not on this page load.
    if (videoOnScreen()) return finish()
    if (Date.now() - started > REFERRAL_POPUP_TIMING.giveUpMs) return finish()
    if (document.getElementById('nt-splash')) return
    splashGoneAt ??= Date.now()
    if (referralPopupBlocked()) {
      busyAt = Date.now()
      return
    }
    if (Date.now() - splashGoneAt < REFERRAL_POPUP_TIMING.afterSplashMs || Date.now() - busyAt < REFERRAL_POPUP_TIMING.afterBusyMs) return
    // Another tab showed it meanwhile.
    if (shownTodayFor(s!.userId!)) return finish()
    markShownToday(s!.userId!)
    window.clearInterval(poll)
    poll = undefined
    phase = 'open'
    reportReferralPopup('referral-popup-shown')
    emit()
  }
  poll = window.setInterval(check, REFERRAL_POPUP_TIMING.pollMs)
  subscribeReferralStatus(check)
}

/** Closed (✕, Learn more, Never show this again): ads may load 3 seconds later. */
export function closeReferralPopup(): void {
  if (phase !== 'open') return
  finish(REFERRAL_POPUP_TIMING.adsAfterMs)
}

export const referralPopupOpenNow = () => phase === 'open'
export const useReferralPopupOpen = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    () => phase === 'open',
    () => false,
  )

/** Test helper. */
export function resetReferralPopup(): void {
  window.clearInterval(poll)
  window.clearTimeout(statusTimer)
  poll = undefined
  if (holding) releaseAds(0, 'referral')
  holding = false
  phase = 'idle'
  emit()
}
