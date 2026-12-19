/**
 * The Christmas theme (src/seasonal/): when it's on, and what its banner says.
 *
 * - Automatic, in Lagos time (WAT, UTC+1 all year): on from SEASON.start
 *   00:00 to SEASON.end 23:59, every year. Nothing to redeploy.
 * - SEASONAL_THEME (a Vercel environment variable, read at build time; a
 *   change needs a redeploy): "auto" (the default) follows the dates, "on"
 *   forces it on, "off" forces it off for everyone.
 * - The owner's early preview and /admin/live's date simulator are checked on
 *   the server (server/seasonal.ts), never here.
 *
 * index.html's splash reads SEASON and the mode too (vite.config.ts fills them in).
 */

export type SeasonalMode = 'auto' | 'on' | 'off'

/** First and last day (MM-DD, Lagos time), inclusive. The season may run into the new year. */
export const SEASON = { start: '12-01', end: '01-06' } as const

export function parseSeasonalMode(raw: string | undefined): SeasonalMode {
  const value = (raw ?? '').trim().toLowerCase()
  return value === 'on' || value === 'off' ? value : 'auto'
}

/** SEASONAL_THEME, as built (vite.config.ts; "off" in unit tests). */
export const SEASONAL_MODE: SeasonalMode = parseSeasonalMode(typeof __SEASONAL_THEME__ === 'string' ? __SEASONAL_THEME__ : 'auto')

/** Today in Lagos (YYYY-MM-DD). Lagos is UTC+1 all year (no daylight saving). */
export const lagosToday = (now: number) => new Date(now + 60 * 60_000).toISOString().slice(0, 10)

/** Whether a Lagos day (YYYY-MM-DD) falls in the season. */
export function inSeason(day: string, season: { start: string; end: string } = SEASON): boolean {
  const monthDay = day.slice(5)
  return season.start <= season.end
    ? season.start <= monthDay && monthDay <= season.end
    : monthDay >= season.start || monthDay <= season.end
}

/** Whether the theme is on for everyone on that Lagos day. */
export const themeOnFor = (day: string, mode: SeasonalMode = SEASONAL_MODE) => (mode === 'auto' ? inSeason(day) : mode === 'on')

/** The year of the season's December: Dec 2026 and Jan 2027 are both the 2026 season. */
export const seasonYear = (day: string) => Number(day.slice(0, 4)) - (day.slice(5) < '07-01' ? 1 : 0)

/** /admin/live's "Pretend today is" choices (server/seasonal.ts stores one for the owner). */
export const SIMULATED_DAYS = ['dec1', 'dec10', 'dec24', 'dec25', 'dec28', 'dec31', 'jan1', 'normal'] as const
export type SimulatedDay = (typeof SIMULATED_DAYS)[number]

/**
 * The day a simulator choice stands for, in the season nearest `today`
 * ("jan1" on 29 Nov 2026 is 1 Jan 2027). "normal": an ordinary day outside the
 * season (the normal theme).
 */
export function simulatedDate(choice: SimulatedDay, today: string): string {
  const year = seasonYear(today)
  if (choice === 'dec1') return `${year}-12-01`
  if (choice === 'dec10') return `${year}-12-10`
  if (choice === 'dec24') return `${year}-12-24`
  if (choice === 'dec25') return `${year}-12-25`
  if (choice === 'dec28') return `${year}-12-28`
  if (choice === 'dec31') return `${year}-12-31`
  if (choice === 'jan1') return `${year + 1}-01-01`
  return `${year}-11-15`
}

export interface SeasonalBanner {
  /**
   * The message's own dismiss key: closing it hides only this message (the
   * countdown's changes every day, as its number does).
   */
  id: string
  icon: string
  text: string
  /** What tapping the message does: the countdown takes you to the Christmas row. */
  action?: 'christmas-row'
}

/** Whole days from a Lagos day to that year's Christmas (0 on the day). */
export const daysToChristmas = (day: string) =>
  Math.round((Date.UTC(Number(day.slice(0, 4)), 11, 25) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000)

/** The banner under the header on a Lagos day (YYYY-MM-DD), if any. */
export function bannerFor(day: string): SeasonalBanner | null {
  const monthDay = day.slice(5)
  const year = Number(day.slice(0, 4))
  if ('12-01' <= monthDay && monthDay <= '12-03') {
    return { id: `new-month-${year}`, icon: '🎄', text: 'Happy New Month! December is here. Grab your popcorn, the festive season has started on NAIJA TR 🍿✨' }
  }
  if ('12-04' <= monthDay && monthDay <= '12-23') {
    const days = daysToChristmas(day)
    return {
      id: `countdown-${day}`,
      icon: '🎄',
      text: `${days} days to Christmas! Get cosy with our 🎄 Christmas Movies & Specials 🍿`,
      action: 'christmas-row',
    }
  }
  if (monthDay === '12-24') {
    return { id: `christmas-eve-${year}`, icon: '🎄', text: 'Christmas Eve! Get cosy with our Christmas Movies & Specials 🍿', action: 'christmas-row' }
  }
  if (monthDay === '12-25' || monthDay === '12-26') {
    return { id: `christmas-${year}`, icon: '🎅', text: 'Merry Christmas from NAIJA TR! Enjoy the holidays with your favourite movies 🎄❤️' }
  }
  if ('12-27' <= monthDay && monthDay <= '12-30') {
    return { id: `holiday-${year}`, icon: '✨', text: 'Holiday mode: binge something good before the year ends 🍿' }
  }
  if (monthDay === '12-31') {
    return { id: `last-day-${year}`, icon: '🎆', text: `Last day of the year! Thank you for watching with us in ${year} 🙏` }
  }
  if ('01-01' <= monthDay && monthDay <= '01-06') {
    return { id: `new-year-${year}`, icon: '🎉', text: `Happy New Year ${year} from NAIJA TR! New year, new movies 🍿` }
  }
  return null
}
