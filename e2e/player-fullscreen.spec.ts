import { expect, test, type BrowserContext, type Frame, type Locator, type Page } from '@playwright/test'

// A returning visitor: the first-visit tour (e2e/tour.spec.ts) is behind them.
test.beforeEach(({ context }) => context.addInitScript(() => (localStorage.setItem('naijatr.tour.seen', '1'), localStorage.setItem('naijatr.nexloft.seen', '1'))))

/**
 * Our fullscreen (src/components/PlayerPanel.tsx, .player--fs): the video fills
 * the whole screen, the pickers / notes / bar are gone, the Exit and Skip
 * buttons float over it and hide after 3 s; Exit brings the page back as it
 * was. Also the iPhone "fake fullscreen" (no element fullscreen there), and our
 * subtitle UI being off (SUBTITLES_ENABLED=false). Desktop and a phone.
 */

const SCREENSHOTS = process.env.E2E_SCREENSHOTS
const press = async (locator: Locator, mobile: boolean) => (mobile ? locator.tap() : locator.click())

const FAKE_PLAYER = `<!doctype html><html><body style="margin:0;background:#123;color:#888;font:14px sans-serif;display:grid;place-items:center;height:100vh">
fake player<script>window.send = (event, info) => parent.postMessage({ source: 'embedmaster_player', event, info }, '*')</script></body></html>`

async function fakeApis(context: BrowserContext) {
  await context.route('**/api/referral/status', (route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ goal: 5, signedIn: false, adFree: false, premium: false, promo: null, trial: null, serverNow: Date.now() }) }),
  )
  await context.route(/uplcm\.com/, (route) => route.fulfill({ contentType: 'text/html', body: '<title>ad</title>' }))
  await context.route('**/api/play/**', (route) =>
    new URL(route.request().url()).searchParams.has('check')
      ? route.fulfill({ contentType: 'application/json', body: '{"available":true}' })
      : route.fulfill({ contentType: 'text/html', body: FAKE_PLAYER }),
  )
  await context.route('**/api/live/**', (route) => route.fulfill({ contentType: 'application/json', body: '{}' }))
}

async function openPlayer(page: Page, mobile: boolean): Promise<Frame> {
  await page.addInitScript(() => localStorage.setItem('naijatr.gate.joined', '1'))
  await page.goto('/?title=movie-550')
  const welcome = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Not now' }) })
  await welcome.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {})
  if (await welcome.isVisible()) await press(welcome.getByRole('button', { name: 'Not now' }), mobile)
  await press(page.getByRole('dialog', { name: 'Fight Club' }).getByRole('button', { name: 'Play', exact: true }), mobile)
  await page.bringToFront()
  for (const other of page.context().pages()) if (other !== page) await other.close()
  await expect(page.locator('.player__frame iframe')).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => page.frames().find((f) => f.url().includes('/api/play/movie/550')), { timeout: 15_000 }).toBeTruthy()
  return page.frames().find((f) => f.url().includes('/api/play/movie/550'))!
}

const frameBox = (page: Page) =>
  page.evaluate(() => {
    const r = document.querySelector('.player__frame iframe')!.getBoundingClientRect()
    return { top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width), height: Math.round(r.height), vw: innerWidth, vh: innerHeight }
  })

async function checkFullscreen(page: Page, player: Frame, mobile: boolean, name: string) {
  const send = (event: string, info?: unknown) => player.evaluate(([e, i]) => (window as unknown as { send: (e: string, i: unknown) => void }).send(e, i), [event, info] as const)
  await send('duration', 6000)
  await send('time', 5)
  // Our subtitles are off: no CC button of ours, no overlay.
  await expect(page.locator('.subs-menu, .subs')).toHaveCount(0)
  await expect(page.getByText('Subtitles: tap the CC button in the player to choose a language.')).toBeVisible()

  // Measured once the button is in view (a click scrolls it there first).
  const fullscreenButton = page.getByRole('button', { name: 'Fullscreen', exact: true })
  await fullscreenButton.scrollIntoViewIfNeeded()
  const before = await frameBox(page)
  await press(fullscreenButton, mobile)
  const section = page.locator('section.player')
  await expect(section).toHaveClass(/player--fs/)
  // The video fills the screen, edge to edge.
  await expect.poll(async () => {
    const b = await frameBox(page)
    return { top: b.top, left: b.left, width: b.width, height: b.height }
  }).toEqual({ top: 0, left: 0, width: before.vw, height: before.vh })
  // Only the floating Exit button: no pickers, notes, Close or My List.
  await expect(page.getByRole('button', { name: 'Exit fullscreen' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Close player/ })).toHaveCount(0)
  await expect(page.locator('.player__notes, .player__servers, .player__hint')).toHaveCount(0, { timeout: 1 }).catch(async () => {
    for (const el of await page.locator('.player__notes, .player__servers, .player__hint').all()) await expect(el).toBeHidden()
  })
  const exitBox = await page.getByRole('button', { name: 'Exit fullscreen' }).boundingBox()
  expect(exitBox!.y, 'Exit sits at the top').toBeLessThan(80)
  if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/fullscreen-${name}.png` })
  // Idle for 3 s: hidden.
  await page.waitForTimeout(3600)
  await expect(page.getByRole('button', { name: 'Exit fullscreen' })).toBeHidden()
  // Paused: back, and stays.
  await send('pause')
  await expect(page.getByRole('button', { name: 'Exit fullscreen' })).toBeVisible()
  await page.waitForTimeout(3600)
  await expect(page.getByRole('button', { name: 'Exit fullscreen' })).toBeVisible()
  // Exit: the normal layout, exactly as before.
  await press(page.getByRole('button', { name: 'Exit fullscreen' }), mobile)
  await expect(section).not.toHaveClass(/player--fs/)
  await expect(page.getByRole('button', { name: /Close player/ })).toBeVisible()
  await expect.poll(() => frameBox(page)).toEqual(before)
}

test('fullscreen fills the screen with only floating buttons; Exit restores the page', async ({ page, context }, testInfo) => {
  const mobile = testInfo.project.name === 'mobile'
  await fakeApis(context)
  const player = await openPlayer(page, mobile)
  await checkFullscreen(page, player, mobile, testInfo.project.name)
})

test('iPhone (no element fullscreen): the window-filling player, with the same layout', async ({ page, context }, testInfo) => {
  const mobile = testInfo.project.name === 'mobile'
  await fakeApis(context)
  await page.addInitScript(() => Object.defineProperty(Document.prototype, 'fullscreenEnabled', { configurable: true, get: () => false }))
  const player = await openPlayer(page, mobile)
  await checkFullscreen(page, player, mobile, `fake-${testInfo.project.name}`)
})
