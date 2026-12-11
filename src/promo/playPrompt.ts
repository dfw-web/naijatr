import { useSyncExternalStore } from 'react'
import { accountStatusNow, useSignInSheet } from '../account/account'
import { holdAdsThisTap, isPlaybackOpen, lagosDay } from '../ads/adManager'
import { gateApplies, gateDone } from '../gate/gateStore'
import { serverTime } from '../referral/status'
import { isTvMode } from '../tv/tvMode'
import { welcomePopupShown } from './welcomeStore'

/**
 * The Play popup for signed-out visitors (PlayPromptHost.tsx): "Sign up free to
 * save your progress and continue on any device" before the player opens.
 * Never forced: "Not now" (or ✕) plays as usual. At most once a day per
 * device, never over another popup (it waits for the Telegram gate's Play
 * instead), and never with an ad on the same tap (if ads are ever back on).
 */

const SHOWN_KEY = 'naijatr.playPrompt.day'
let shownThisVisit: string | null = null

interface Pending {
  action: () => void
}

let pending: Pending | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())

/** Shown today (Lagos) on this device already. */
export function playPromptShownToday(now = serverTime()): boolean {
  const today = lagosDay(now)
  if (shownThisVisit === today) return true
  try {
    return localStorage.getItem(SHOWN_KEY) === today
  } catch {
    return false
  }
}

function markShown(now = serverTime()) {
  shownThisVisit = lagosDay(now)
  try {
    localStorage.setItem(SHOWN_KEY, shownThisVisit)
  } catch {
    // This visit only.
  }
}

/** Another popup or sheet is up (or a player): the prompt doesn't add itself on top. */
const somethingOpen = () => isPlaybackOpen() || document.querySelector('[role="dialog"], [aria-modal="true"]') !== null

/** Whether this Play shows the popup. */
export function playPromptDue(): boolean {
  if (accountStatusNow() !== 'signedOut' || isTvMode()) return false
  if (playPromptShownToday()) return false
  // The welcome popup is up, or was shown on this page load: not both on one visit.
  if (welcomePopupShown()) return false
  // The Telegram gate asks first on this Play: one popup per Play.
  if (gateApplies() && !gateDone()) return false
  return !somethingOpen()
}

/** Runs `action` (the playback) now, or after the popup. Call it from the Play button's click. */
export function playAfterPlayPrompt(action: () => void): void {
  if (!playPromptDue()) return action()
  // No ad on the tap that opens it.
  holdAdsThisTap()
  markShown()
  pending = { action }
  emit()
}

/** "Not now" or ✕: close and play as usual (no ad on this tap either). */
export function continueWithoutAccount(): void {
  const current = pending
  pending = null
  emit()
  holdAdsThisTap()
  current?.action()
}

/** "Sign up free": close; the sign-up sheet opens (the caller opens it). */
export function closePlayPrompt(): void {
  pending = null
  emit()
  holdAdsThisTap()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const usePlayPromptOpen = () => {
  const sheet = useSignInSheet()
  return useSyncExternalStore(subscribe, () => pending !== null, () => false) && sheet === null
}

/** Test helper. */
export function resetPlayPrompt() {
  pending = null
  shownThisVisit = null
  emit()
}
