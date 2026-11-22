/**
 * The small "NEW" badges on Short Dramas and Live Football (the Explore tiles,
 * the menu, the bottom bar): for each visitor's first 14 days, counted from
 * their first visit on this device.
 */

const FIRST_SEEN_KEY = 'naijatr.firstSeen'
export const NEW_BADGE_DAYS = 14

let firstSeen: number | null = null

function firstSeenAt(now: number): number {
  if (firstSeen !== null) return firstSeen
  try {
    const stored = Number(localStorage.getItem(FIRST_SEEN_KEY))
    if (stored > 0 && stored <= now) firstSeen = stored
    else {
      firstSeen = now
      localStorage.setItem(FIRST_SEEN_KEY, String(now))
    }
  } catch {
    firstSeen = now
  }
  return firstSeen
}

/** Still within this visitor's first 14 days. */
export const showNewBadges = (now = Date.now()): boolean => now - firstSeenAt(now) < NEW_BADGE_DAYS * 24 * 60 * 60 * 1000

/** Sections that get the badge (navigation ids). */
export const NEW_SECTIONS = new Set(['dramas', 'football'])

/** Test helper. */
export function resetNewBadges(): void {
  firstSeen = null
  try {
    localStorage.removeItem(FIRST_SEEN_KEY)
  } catch {
    // Nothing kept.
  }
}
