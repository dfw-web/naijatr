import { createElement, Fragment, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { accessToken, accountStatusNow, accountUserNow, onAccountChange } from '../account/account'
import { installQuietZones, isPlaybackOpen, QUIET_ADS_ATTR } from '../ads/adManager'
import { isTvMode } from '../tv/tvMode'
import {
  bannerFor,
  inSeason,
  lagosToday,
  SEASONAL_MODE,
  seasonYear,
  simulatedDate,
  SIMULATED_DAYS,
  themeOnFor,
  type SeasonalMode,
  type SimulatedDay,
} from '../config/seasonal'

/**
 * Whether this visitor gets the Christmas theme, and for which day. The only
 * seasonal code in the main bundle: the theme itself (./christmas.tsx, its CSS,
 * the snow, the banner, the home row) is a separate chunk, loaded only while
 * the theme is on.
 *
 * - Everyone: on by date in Lagos time (src/config/seasonal.ts), re-checked at
 *   each Lagos midnight, so an open tab switches on 1 Dec and off after 6 Jan.
 * - The owner's account (checked by the server: /api/account/seasonal) sees it
 *   before the season, with a "Preview mode" badge, and follows /admin/live's
 *   "Pretend today is" simulator. Other signed-in accounts ask once a day.
 */

export interface SeasonalState {
  /** The theme is on for this visitor. */
  active: boolean
  /** The Lagos day it is, or is pretended to be (the banner's day). */
  day: string
  /** The owner's early look, before the season starts for everyone (the badge). */
  preview: boolean
  /** The simulator's choice, for the owner only. */
  simulate: SimulatedDay | null
}

/** Set on the owner's device once the server says so: index.html's splash wears its Santa hat early too. */
export const PREVIEW_FLAG_KEY = 'naijatr.xmas.preview'
/** "This account isn't the owner's", per account and day, so other accounts ask once a day. */
const NOT_OWNER_KEY = 'naijatr.xmas.checked'
const SEASONAL_API = '/api/account/seasonal'

interface Options {
  now?: () => number
  mode?: SeasonalMode
  fetchImpl?: typeof fetch
  /** Loads and shows the theme; returns how to take it down (tests pass their own). */
  load?: () => Promise<() => void>
}

let state: SeasonalState = { active: false, day: '', preview: false, simulate: null }
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const seasonalNow = () => state
export const useSeasonal = () => useSyncExternalStore(subscribe, () => state, () => state)

/** What the lazy theme chunk (./christmas.tsx) gets from the main bundle, so it imports none of it. */
export const christmasDeps = {
  react: { createElement, Fragment, useEffect, useRef, useState, useSyncExternalStore },
  createPortal,
  createRoot,
  useSeasonal,
  isPlaybackOpen, installQuietZones, quietAdsAttr: QUIET_ADS_ATTR, isTvMode, bannerFor, lagosToday }
export type ChristmasDeps = typeof christmasDeps

/** The owner's answer from the server; null until then (or for anyone else). */
let owner: { simulate: SimulatedDay | null } | null = null
let checkedUser: string | null = null
let options: Required<Options>
let unmount: (() => void) | null = null
let loading: Promise<void> | null = null
let midnightTimer = 0
let stopAccount: (() => void) | null = null

const storage = {
  get(key: string) {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  set(key: string, value: string | null) {
    try {
      if (value === null) localStorage.removeItem(key)
      else localStorage.setItem(key, value)
    } catch {
      // Storage blocked: asked again next time.
    }
  },
}

/** What the theme should be now, from the date, the mode and the owner's answer. */
export function seasonalFor(today: string, mode: SeasonalMode, ownerAnswer: { simulate: SimulatedDay | null } | null): SeasonalState {
  const forEveryone = themeOnFor(today, mode)
  if (!ownerAnswer || mode === 'off') return { active: forEveryone, day: today, preview: false, simulate: null }
  const { simulate } = ownerAnswer
  const preview = !forEveryone
  if (simulate === 'normal') return { active: false, day: simulatedDate('normal', today), preview: false, simulate }
  if (simulate) return { active: true, day: simulatedDate(simulate, today), preview, simulate }
  // Before the season: the banner of its first day.
  return { active: true, day: inSeason(today) ? today : `${seasonYear(today)}-12-01`, preview, simulate: null }
}

function setState(next: SeasonalState) {
  const was = state
  if (was.active === next.active && was.day === next.day && was.preview === next.preview && was.simulate === next.simulate) return
  state = next
  if (next.active !== was.active) showTheme(next.active)
  listeners.forEach((listener) => listener())
}

function showTheme(on: boolean) {
  document.documentElement.classList.toggle('xmas', on)
  if (on && !unmount && !loading) {
    loading = options
      .load()
      .then((down) => {
        loading = null
        // Switched off while it loaded.
        if (!state.active) return down()
        unmount = down
      })
      .catch(() => {
        loading = null
      })
  }
  if (!on && unmount) {
    unmount()
    unmount = null
  }
}

const recompute = () => setState(seasonalFor(lagosToday(options.now()), options.mode, owner))

/** At each Lagos midnight (+1 s): the date may have switched the theme on or off. */
function scheduleMidnight() {
  window.clearTimeout(midnightTimer)
  const now = options.now()
  const wat = now + 60 * 60_000
  const nextMidnight = Math.floor(wat / 86_400_000 + 1) * 86_400_000 - 60 * 60_000
  midnightTimer = window.setTimeout(() => {
    recompute()
    scheduleMidnight()
  }, nextMidnight - now + 1000)
}

async function checkOwner() {
  const user = accountUserNow()
  if (!user) {
    checkedUser = null
    // Signed out (not just still checking): the splash forgets its early hat.
    if (accountStatusNow() !== 'checking') storage.set(PREVIEW_FLAG_KEY, null)
    if (owner) {
      owner = null
      recompute()
    }
    return
  }
  if (options.mode === 'off' || checkedUser === user.id) return
  checkedUser = user.id
  const today = lagosToday(options.now())
  if (storage.get(NOT_OWNER_KEY) === `${user.id}|${today}`) return
  try {
    const token = await accessToken()
    if (!token) return
    const response = await options.fetchImpl(SEASONAL_API, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
    if (!response.ok) return
    const body = (await response.json()) as { preview?: unknown; simulate?: unknown }
    // Signed out (or into another account) while asking.
    if (accountUserNow()?.id !== user.id) return
    if (body.preview === true) {
      const simulate = SIMULATED_DAYS.find((choice) => choice === body.simulate) ?? null
      owner = { simulate }
      storage.set(PREVIEW_FLAG_KEY, simulate === 'normal' ? null : '1')
    } else {
      owner = null
      storage.set(PREVIEW_FLAG_KEY, null)
      storage.set(NOT_OWNER_KEY, `${user.id}|${today}`)
    }
    recompute()
  } catch {
    // Offline or not deployed (dev): the date alone decides.
  }
}

/** Called once from main.tsx, for every section of the site. */
export function startSeasonal(given: Options = {}) {
  options = {
    now: given.now ?? Date.now,
    mode: given.mode ?? SEASONAL_MODE,
    fetchImpl: given.fetchImpl ?? ((...args) => fetch(...args)),
    load: given.load ?? (() => import('./christmas').then((module) => module.mountChristmas(christmasDeps))),
  }
  recompute()
  scheduleMidnight()
  stopAccount?.()
  stopAccount = onAccountChange(() => void checkOwner())
  void checkOwner()
}

/** Test helper. */
export function resetSeasonal() {
  stopAccount?.()
  stopAccount = null
  window.clearTimeout(midnightTimer)
  unmount?.()
  unmount = null
  loading = null
  owner = null
  checkedUser = null
  state = { active: false, day: '', preview: false, simulate: null }
  document.documentElement.classList.remove('xmas')
}
