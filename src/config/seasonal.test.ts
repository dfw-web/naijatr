import { describe, expect, it } from 'vitest'
import { bannerFor, inSeason, lagosToday, parseSeasonalMode, seasonYear, simulatedDate, themeOnFor } from './seasonal'

/** A moment in Lagos time (WAT, UTC+1). */
const wat = (local: string) => Date.parse(`${local}+01:00`)

describe('the Christmas theme’s dates (Lagos time)', () => {
  it('switches on at 00:00 WAT on 1 December and off after 23:59 WAT on 6 January', () => {
    const on = (local: string) => themeOnFor(lagosToday(wat(local)), 'auto')
    expect(on('2026-11-30T23:59:59')).toBe(false)
    expect(on('2026-12-01T00:00:00')).toBe(true)
    expect(on('2026-12-25T12:00:00')).toBe(true)
    expect(on('2027-01-01T00:00:00')).toBe(true)
    expect(on('2027-01-06T23:59:59')).toBe(true)
    expect(on('2027-01-07T00:00:00')).toBe(false)
    expect(on('2027-06-15T12:00:00')).toBe(false)
  })

  it('uses Lagos time, not UTC: 23:30 UTC on 30 Nov is already 1 Dec in Lagos', () => {
    expect(lagosToday(Date.parse('2026-11-30T23:30:00Z'))).toBe('2026-12-01')
    expect(lagosToday(Date.parse('2027-01-06T22:59:00Z'))).toBe('2027-01-06')
    expect(lagosToday(Date.parse('2027-01-06T23:00:00Z'))).toBe('2027-01-07')
  })

  it('is forced on or off by SEASONAL_THEME', () => {
    expect(parseSeasonalMode(' ON ')).toBe('on')
    expect(parseSeasonalMode('off')).toBe('off')
    expect(parseSeasonalMode('')).toBe('auto')
    expect(parseSeasonalMode('maybe')).toBe('auto')
    expect(themeOnFor('2026-07-01', 'on')).toBe(true)
    expect(themeOnFor('2026-12-25', 'off')).toBe(false)
  })

  it('handles a season that stays inside one year too', () => {
    expect(inSeason('2026-03-05', { start: '03-01', end: '03-10' })).toBe(true)
    expect(inSeason('2026-03-11', { start: '03-01', end: '03-10' })).toBe(false)
  })

  it('maps the simulator’s choices to the nearest season', () => {
    expect(seasonYear('2026-11-29')).toBe(2026)
    expect(seasonYear('2027-01-03')).toBe(2026)
    expect(simulatedDate('dec1', '2026-11-29')).toBe('2026-12-01')
    expect(simulatedDate('jan1', '2026-11-29')).toBe('2027-01-01')
    expect(simulatedDate('dec31', '2027-01-03')).toBe('2026-12-31')
    expect(themeOnFor(simulatedDate('normal', '2026-12-10'), 'auto')).toBe(false)
  })
})

describe('the seasonal banner', () => {
  it('says the right thing on each day', () => {
    expect(bannerFor('2026-11-30')).toBeNull()
    expect(bannerFor('2026-12-01')?.text).toBe('Happy New Month! December is here. Grab your popcorn, the festive season has started on NAIJA TR 🍿✨')
    expect(bannerFor('2026-12-01')?.icon).toBe('🎄')
    expect(bannerFor('2026-12-24')?.icon).toBe('🎄')
    expect(bannerFor('2026-12-25')?.text).toBe('Merry Christmas from NAIJA TR! Enjoy the holidays with your favourite movies 🎄❤️')
    expect(bannerFor('2026-12-26')?.icon).toBe('🎅')
    expect(bannerFor('2026-12-27')).toBeNull()
    expect(bannerFor('2026-12-31')?.text).toBe('Last day of the year! Thank you for watching with us in 2026 🙏')
    expect(bannerFor('2027-01-01')?.text).toBe('Happy New Year 2027 from NAIJA TR! New year, new movies 🍿')
    expect(bannerFor('2027-01-06')?.icon).toBe('🎉')
    expect(bannerFor('2027-01-07')).toBeNull()
  })
})
