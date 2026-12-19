import { describe, expect, it } from 'vitest'
import { bannerFor, daysToChristmas, inSeason, lagosToday, parseSeasonalMode, seasonYear, simulatedDate, themeOnFor } from './seasonal'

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

describe('the seasonal banner, day by day (Lagos time)', () => {
  /** The banner at a moment in Lagos, from the clock (as the site works it out). */
  const at = (local: string) => bannerFor(lagosToday(wat(local)))
  const say = (local: string) => {
    const banner = at(local)
    return banner && `${banner.icon} ${banner.text}`
  }

  it('none before 1 December', () => {
    expect(at('2026-11-30T23:59:59')).toBeNull()
  })

  it.each(['2026-12-01T00:00:00', '2026-12-02T12:00:00', '2026-12-03T23:59:59'])('1–3 Dec (%s): Happy New Month', (local) => {
    expect(say(local)).toBe('🎄 Happy New Month! December is here. Grab your popcorn, the festive season has started on NAIJA TR 🍿✨')
    expect(at(local)?.id).toBe('new-month-2026')
    expect(at(local)?.action).toBeUndefined()
  })

  it.each([
    ['2026-12-04T00:00:00', 21],
    ['2026-12-10T09:00:00', 15],
    ['2026-12-19T18:00:00', 6],
    ['2026-12-23T23:59:59', 2],
  ])('4–23 Dec (%s): %i days to Christmas, counting down, to the Christmas row', (local, days) => {
    expect(say(local)).toBe(`🎄 ${days} days to Christmas! Get cosy with our 🎄 Christmas Movies & Specials 🍿`)
    expect(at(local)?.action).toBe('christmas-row')
  })

  it('the countdown counts down every day, each day with its own dismiss key', () => {
    const ids = new Set<string>()
    for (let d = 4; d <= 23; d++) {
      const day = `2026-12-${String(d).padStart(2, '0')}`
      expect(bannerFor(day)?.text).toMatch(new RegExp(`^${25 - d} days to Christmas!`))
      ids.add(bannerFor(day)!.id)
    }
    expect(ids.size).toBe(20)
  })

  it('24 Dec: Christmas Eve, to the Christmas row', () => {
    expect(say('2026-12-24T00:00:00')).toBe('🎄 Christmas Eve! Get cosy with our Christmas Movies & Specials 🍿')
    expect(say('2026-12-24T23:59:59')).toBe('🎄 Christmas Eve! Get cosy with our Christmas Movies & Specials 🍿')
    expect(at('2026-12-24T12:00:00')?.action).toBe('christmas-row')
  })

  it.each(['2026-12-25T00:00:00', '2026-12-26T23:59:59'])('25–26 Dec (%s): Merry Christmas', (local) => {
    expect(say(local)).toBe('🎅 Merry Christmas from NAIJA TR! Enjoy the holidays with your favourite movies 🎄❤️')
  })

  it.each(['2026-12-27T00:00:00', '2026-12-28T12:00:00', '2026-12-30T23:59:59'])('27–30 Dec (%s): Holiday mode', (local) => {
    expect(say(local)).toBe('✨ Holiday mode: binge something good before the year ends 🍿')
  })

  it('31 Dec: last day of the year', () => {
    expect(say('2026-12-31T00:00:00')).toBe('🎆 Last day of the year! Thank you for watching with us in 2026 🙏')
    expect(say('2026-12-31T23:59:59')).toBe('🎆 Last day of the year! Thank you for watching with us in 2026 🙏')
  })

  it.each(['2027-01-01T00:00:00', '2027-01-03T12:00:00', '2027-01-06T23:59:59'])('1–6 Jan (%s): Happy New Year 2027', (local) => {
    expect(say(local)).toBe('🎉 Happy New Year 2027 from NAIJA TR! New year, new movies 🍿')
  })

  it('none after 6 January', () => {
    expect(at('2027-01-07T00:00:00')).toBeNull()
  })

  it('goes by Lagos time, not UTC: 23:30 UTC on 24 Dec is already Christmas in Lagos', () => {
    expect(bannerFor(lagosToday(Date.parse('2026-12-24T23:30:00Z')))?.icon).toBe('🎅')
    expect(bannerFor(lagosToday(Date.parse('2026-12-24T22:59:00Z')))?.text).toMatch(/^Christmas Eve!/)
  })

  it('every message has its own dismiss key', () => {
    const ids = ['2026-12-02', '2026-12-10', '2026-12-24', '2026-12-25', '2026-12-28', '2026-12-31', '2027-01-02'].map((day) => bannerFor(day)!.id)
    expect(new Set(ids).size).toBe(ids.length)
    // A message's key holds for all its days.
    expect(bannerFor('2026-12-25')!.id).toBe(bannerFor('2026-12-26')!.id)
    expect(bannerFor('2026-12-27')!.id).toBe(bannerFor('2026-12-30')!.id)
    expect(bannerFor('2027-01-01')!.id).toBe(bannerFor('2027-01-06')!.id)
  })
})

describe('days to Christmas', () => {
  it('counts whole Lagos days', () => {
    expect(daysToChristmas('2026-12-24')).toBe(1)
    expect(daysToChristmas('2026-12-04')).toBe(21)
    expect(daysToChristmas('2026-12-25')).toBe(0)
  })
})
