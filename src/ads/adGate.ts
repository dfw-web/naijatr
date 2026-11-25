/**
 * One switch in front of every ad: the Multitags (monetag.ts), the direct-link
 * ad (adManager.ts) and the TV ad slots (tv/AdSlot.tsx). Open unless something
 * holds it: the welcome popup for signed-out visitors (src/promo/welcomeStore.ts)
 * holds it from the page load until 3 seconds after the popup has closed.
 *
 * Why a gate and not a flag: the ad networks' scripts add their own page-wide
 * tap listeners the moment they load, and can't be paused. So while the gate
 * is held, no ad script is ever added to the page at all.
 *
 * No imports: everything ad-related can depend on it.
 */

/**
 * Who holds it: the welcome popup and the tour share the default key (as
 * before); the referral program's daily popup holds its own ("referral"), so
 * one releasing never lets ads in while the other still needs them away.
 */
const holds = new Set<string>()
const timers = new Map<string, number>()
const waiting = new Set<() => void>()

/** True when ads may load and open now. */
export const adsAllowedNow = (): boolean => holds.size === 0

/** Holds every ad until releaseAds (with the same key). */
export function holdAds(key = 'default'): void {
  window.clearTimeout(timers.get(key))
  timers.delete(key)
  holds.add(key)
}

/** Lets ads load again (as far as `key` goes), now or after `delayMs`. */
export function releaseAds(delayMs = 0, key = 'default'): void {
  window.clearTimeout(timers.get(key))
  timers.delete(key)
  const open = () => {
    timers.delete(key)
    holds.delete(key)
    if (holds.size > 0) return
    const due = [...waiting]
    waiting.clear()
    for (const fn of due) fn()
  }
  if (delayMs > 0) timers.set(key, window.setTimeout(open, delayMs))
  else open()
}

/** Runs `fn` once ads are allowed (now, if they are). Returns a cancel. */
export function whenAdsAllowed(fn: () => void): () => void {
  if (holds.size === 0) {
    fn()
    return () => undefined
  }
  waiting.add(fn)
  return () => void waiting.delete(fn)
}

/** Test helper. */
export function resetAdGate(): void {
  for (const timer of timers.values()) window.clearTimeout(timer)
  timers.clear()
  holds.clear()
  waiting.clear()
}
