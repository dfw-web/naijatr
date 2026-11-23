import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_AD_ATTR } from '../ads/authGuard'
import { NexloftBand, NexloftSpotlightHost } from './Nexloft'
import { resetSpotlight, SPOTLIGHT_SEEN_KEY, SPOTLIGHT_TIMING, spotlightSeen } from './nexloftStore'
import { closeTour, openTour } from './tourStore'

let beacons: string[] = []
let now = 0
let clock: { mockRestore: () => void } | undefined

beforeEach(() => {
  vi.useFakeTimers()
  now = 0
  clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
  beacons = []
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: vi.fn((_url: string, body: Blob) => {
      void body.text().then((text) => beacons.push((JSON.parse(text) as { event: string }).event))
      return true
    }),
  })
  resetSpotlight()
})
afterEach(() => {
  vi.useRealTimers()
  clock?.mockRestore()
  document.getElementById('nt-splash')?.remove()
  resetSpotlight()
})

/** Moves both clocks on. */
const advance = (ms: number) =>
  act(() => {
    now += ms
    vi.advanceTimersByTime(ms)
  })

describe('the footer band', () => {
  it('says who built the site, with the links, and is data-no-ad', () => {
    render(<NexloftBand />)
    const band = screen.getByRole('complementary', { name: 'Built by Nexloft Digital' })
    expect(band).toHaveTextContent('🚀 This site was designed & built by Nexloft Digital')
    expect(band).toHaveTextContent('We build fast, modern websites & apps for businesses. Want one like NAIJA TR?')
    for (const name of ['Nexloft Digital', "Let's talk →", 'www.nexloftdigital.com.ng']) {
      const link = within(band).getByRole('link', { name })
      expect(link).toHaveAttribute('href', 'https://www.nexloftdigital.com.ng')
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener')
    }
    expect(within(band).getByRole('link', { name: 'hello@nexloftdigital.com.ng' })).toHaveAttribute('href', 'mailto:hello@nexloftdigital.com.ng')
    for (const el of [band, ...band.querySelectorAll('a, p')]) expect(el).toHaveAttribute(NO_AD_ATTR)
  })
})

describe('the one-time spotlight', () => {
  it('shows 20 s in, once per device, and hides itself after 12 s', async () => {
    const view = render(<NexloftSpotlightHost />)
    advance(SPOTLIGHT_TIMING.delayMs - 1000)
    expect(screen.queryByRole('complementary')).toBeNull()
    advance(1000)
    const card = screen.getByRole('complementary', { name: 'Built by Nexloft Digital' })
    expect(card).toHaveTextContent('Built by Nexloft Digital. We make websites like this for businesses.')
    expect(card).toHaveAttribute(NO_AD_ATTR)
    expect(within(card).getByRole('button', { name: 'Close' })).toHaveAttribute(NO_AD_ATTR)
    expect(within(card).getByRole('link', { name: "Let's talk →" })).toHaveAttribute(NO_AD_ATTR)
    expect(spotlightSeen()).toBe(true)
    advance(SPOTLIGHT_TIMING.hideMs)
    expect(screen.queryByRole('complementary')).toBeNull()
    view.unmount()
    // The next page load: not again.
    render(<NexloftSpotlightHost />)
    advance(SPOTLIGHT_TIMING.delayMs * 2)
    expect(screen.queryByRole('complementary')).toBeNull()
    await act(async () => void (await vi.runAllTimersAsync()))
  })

  it('closes with ✕, counted', async () => {
    render(<NexloftSpotlightHost />)
    advance(SPOTLIGHT_TIMING.delayMs)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('complementary')).toBeNull()
    vi.useRealTimers()
    await new Promise((r) => setTimeout(r, 0))
    expect(beacons).toEqual(['nexloft-shown', 'nexloft-close'])
  })

  it('shows early once half the home page is scrolled', () => {
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 3000 })
    render(<NexloftSpotlightHost />)
    advance(2000)
    act(() => {
      window.scrollY = 1200
      window.dispatchEvent(new Event('scroll'))
    })
    advance(SPOTLIGHT_TIMING.pollMs)
    expect(screen.getByRole('complementary', { name: 'Built by Nexloft Digital' })).toBeInTheDocument()
    window.scrollY = 0
  })

  it('waits for the splash and the tour, then 5 s more', () => {
    const splash = document.createElement('div')
    splash.id = 'nt-splash'
    document.body.append(splash)
    render(<NexloftSpotlightHost />)
    advance(SPOTLIGHT_TIMING.delayMs + 2000)
    expect(screen.queryByRole('complementary')).toBeNull()
    splash.remove()
    act(() => openTour('replay'))
    advance(10_000)
    expect(screen.queryByRole('complementary')).toBeNull()
    act(() => closeTour('skip'))
    advance(SPOTLIGHT_TIMING.afterBusyMs - 1000)
    expect(screen.queryByRole('complementary')).toBeNull()
    advance(1000)
    expect(screen.getByRole('complementary')).toBeInTheDocument()
  })

  it('never over a video: it goes when one starts', () => {
    render(<NexloftSpotlightHost />)
    advance(SPOTLIGHT_TIMING.delayMs)
    expect(screen.getByRole('complementary')).toBeInTheDocument()
    const frame = document.createElement('iframe')
    frame.className = 'player__frame'
    document.body.append(frame)
    advance(SPOTLIGHT_TIMING.pollMs)
    expect(screen.queryByRole('complementary')).toBeNull()
    frame.remove()
    expect(localStorage.getItem(SPOTLIGHT_SEEN_KEY)).not.toBeNull()
  })
})
