import { expect, test } from '@playwright/test'
import { DRAMA_ID, TITLE, fakeApis, videoTime } from './dramaFakes'

// A returning visitor: the first-visit tour (e2e/tour.spec.ts) is behind them.
test.beforeEach(({ context }) => context.addInitScript(() => (localStorage.setItem('naijatr.tour.seen', '1'), localStorage.setItem('naijatr.nexloft.seen', '1'))))

// Real Chrome: Playwright's own Chromium can't play H.264 MP4 (the drama apps' videos, and this test's).
test.use({ channel: 'chrome' })

/**
 * The vertical player sits in the middle of the screen, whole (nothing
 * cropped, no sideways scroll), with a long title cut short on one line,
 * on a small phone in portrait and landscape and on a desktop.
 */
for (const [name, viewport] of [
  ['small phone, portrait', { width: 375, height: 667 }],
  ['small phone, landscape', { width: 667, height: 375 }],
  ['desktop', { width: 1280, height: 800 }],
] as const) {
  test(`the drama player is centred and whole: ${name}`, async ({ page, context }) => {
    test.setTimeout(60_000)
    await page.setViewportSize(viewport)
    await fakeApis(context, null)
    await page.goto(`/dramas/dramabox/${DRAMA_ID}?ep=ep3`)
    await expect(page.getByRole('dialog', { name: `${TITLE}, episode 3` })).toBeVisible()
    await expect.poll(() => videoTime(page), { timeout: 20_000 }).toBeGreaterThanOrEqual(0)

    const box = await page.evaluate(() => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
      const title = document.querySelector('.dr-player__title')!
      return {
        width: innerWidth,
        height: innerHeight,
        scroll: document.documentElement.scrollWidth,
        player: rect('.dr-player'),
        video: rect('.dr-player__video'),
        close: rect('.dr-player__close'),
        nav: rect('.dr-player__nav'),
        titleCut: title.scrollWidth > title.clientWidth,
        titleRight: title.getBoundingClientRect().right,
        titleHeight: title.getBoundingClientRect().height,
      }
    })
    // No sideways scroll; the player is the screen.
    expect(box.scroll).toBeLessThanOrEqual(box.width)
    expect(box.player.width).toBeLessThanOrEqual(box.width + 0.5)
    // The video is inside the screen and in the middle of it.
    expect(box.video.left).toBeGreaterThanOrEqual(-0.5)
    expect(box.video.right).toBeLessThanOrEqual(box.width + 0.5)
    expect(Math.abs(box.video.left + box.video.width / 2 - box.width / 2)).toBeLessThanOrEqual(1)
    // Between the header and the Previous/Next bar.
    expect(box.video.top).toBeGreaterThanOrEqual(box.close.bottom - 0.5)
    expect(box.video.bottom).toBeLessThanOrEqual(box.nav.top + 0.5)
    expect(box.nav.bottom).toBeLessThanOrEqual(box.height + 0.5)
    // ✕ on the left; the title stays on one line, inside the screen.
    expect(box.close.left).toBeLessThan(box.width / 4)
    expect(box.titleRight).toBeLessThanOrEqual(box.width + 0.5)
    expect(box.titleHeight).toBeLessThan(40)
    if (box.width < 500) expect(box.titleCut).toBe(true)
  })
}
