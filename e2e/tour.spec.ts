import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'

/**
 * The first-visit tour (src/promo/tourStore.ts), the home page's Explore tiles
 * and the phone's bottom bar, in a real browser on desktop and a phone, with
 * the real Monetag Multitag: no ad of any kind while the tour is open nor in
 * the 3 s after; the tour on a first visit, the welcome popup on the next page
 * load, never both; nothing for signed-in accounts; TV mode.
 */

const SCREENSHOTS = process.env.E2E_SCREENSHOTS
const press = async (locator: Locator, mobile: boolean) => (mobile ? locator.tap() : locator.click())
const tour = (page: Page) => page.getByRole('dialog', { name: 'Welcome to NAIJA TR' })
const welcome = (page: Page) => page.getByRole('dialog', { name: /NAIJA TR is ad-free this week|Tired of ads/ })

async function fakeApis(context: BrowserContext) {
  const now = Date.now()
  // No promo week (an ended one would bring the "Ads are back" card).
  const status = { goal: 5, promo: null, trial: null, serverNow: now }
  await context.route('**/api/referral/status', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(route.request().headers().authorization ? { ...status, signedIn: true, userId: 'u', adFree: false, premium: false } : { ...status, signedIn: false, adFree: false, premium: false }),
    }),
  )
  await context.route(/uplcm\.com/, (route) => route.fulfill({ contentType: 'text/html', body: '<title>ad</title>' }))
  // Today's football: two matches, one on now.
  await context.route('**/api/football/fixtures?date=*', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          { fixture: { id: 1, date: new Date().toISOString(), status: { short: '2H', long: 'Second Half', elapsed: 60 } } },
          { fixture: { id: 2, date: new Date().toISOString(), status: { short: 'NS', long: 'Not Started', elapsed: null } } },
        ],
      }),
    }),
  )
  const user = { id: '00000000-0000-4000-8000-00000000e2e0', aud: 'authenticated', role: 'authenticated', email: 'e2e@example.com', email_confirmed_at: '2026-01-01T00:00:00Z', user_metadata: { password_set: true }, app_metadata: { provider: 'email' }, identities: [], created_at: '2026-01-01T00:00:00Z' }
  await context.route(/\.supabase\.co\//, (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/auth/v1/user')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(user) })
    if (url.pathname.includes('/rest/v1/')) return route.fulfill({ contentType: 'application/json', body: '[]' })
    return route.fulfill({ contentType: 'application/json', body: '{}' })
  })
  const events: string[] = []
  context.on('request', (request) => {
    if (request.url().endsWith('/api/live/ad')) events.push((request.postDataJSON() as { event: string }).event)
  })
  await context.route('**/api/live/**', (route) => route.fulfill({ contentType: 'application/json', body: '{}' }))
  return { user, events }
}

/** No ad script, ad frame or third-party overlay on the page. */
async function expectNoAds(page: Page, where: string) {
  const found = await page.evaluate(() => {
    const own = location.origin
    return {
      zones: document.querySelectorAll('script[data-zone]').length,
      frames: [...document.querySelectorAll<HTMLIFrameElement>('iframe')].map((f) => f.src || 'about:blank').filter((src) => !src.startsWith(own)),
      scripts: [...document.querySelectorAll<HTMLScriptElement>('script[src]')].map((s) => s.src).filter((src) => !src.startsWith(own) && !/vercel/.test(src)),
    }
  })
  expect(found, where).toEqual({ zones: 0, frames: [], scripts: [] })
}

test('first visit: the tour, no ads while open or for 3 s after; the next load has the welcome popup, never both', async ({ page, context }, testInfo) => {
  const mobile = testInfo.project.name === 'mobile'
  const { events } = await fakeApis(context)
  const tabs: number[] = []
  context.on('page', () => tabs.push(Date.now()))
  await page.goto('/')
  await expect(tour(page)).toBeVisible({ timeout: 15_000 })
  await expect(welcome(page)).toHaveCount(0)
  // Easy to skip: Skip and ✕ visible on the card.
  await expect(tour(page).getByRole('button', { name: 'Skip' })).toBeVisible()
  await expect(tour(page).getByRole('button', { name: 'Close the tour' })).toBeVisible()
  if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/tour-1-${testInfo.project.name}.png` })
  await page.waitForTimeout(2000)
  await expectNoAds(page, 'tour open')

  // Through the cards: Next, a swipe on the phone.
  // First: there are ads, and signing up gives 7 days ad-free (no button there).
  await expect(tour(page).getByText('NAIJA TR is free, with ads. Sign up free and get 7 days ad-free (👑 Premium).')).toBeVisible()
  await press(tour(page).getByRole('button', { name: 'Next' }), mobile)
  await expect(tour(page).getByRole('button', { name: 'Card 2: Movies & Series' })).toHaveAttribute('aria-current', 'step')
  if (mobile) {
    const card = await tour(page).locator('.tour__card').boundingBox()
    const y = card!.y + card!.height / 2
    await page.evaluate(({ x1, x2, y }) => {
      const el = document.querySelector('.tour__card')!
      el.dispatchEvent(new PointerEvent('pointerdown', { clientX: x1, clientY: y, bubbles: true }))
      el.dispatchEvent(new PointerEvent('pointerup', { clientX: x2, clientY: y, bubbles: true }))
    }, { x1: card!.x + card!.width - 30, x2: card!.x + 30, y })
  } else {
    await page.keyboard.press('ArrowRight')
  }
  await expect(tour(page).getByRole('button', { name: 'Card 3: Short Dramas' })).toHaveAttribute('aria-current', 'step')
  await press(tour(page).getByRole('button', { name: 'Next' }), mobile)
  await press(tour(page).getByRole('button', { name: 'Next' }), mobile)
  // Last: Sign up, with its button.
  await expect(tour(page).getByRole('button', { name: 'Sign up free', exact: true })).toBeVisible()
  await expect(tour(page).getByRole('button', { name: 'Maybe later, start watching' })).toBeVisible()
  if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/tour-4-${testInfo.project.name}.png` })
  await expectNoAds(page, 'tour open, last card')

  const closedAt = Date.now()
  await press(tour(page).getByRole('button', { name: 'Maybe later, start watching' }), mobile)
  await expect(tour(page)).toHaveCount(0)
  await page.waitForTimeout(1500)
  await expectNoAds(page, 'just after the tour')
  expect(tabs.filter((at) => at >= closedAt), 'no ad tab from the closing tap').toEqual([])
  // Ads as usual from 3 s after it closed.
  await expect(page.locator('script[data-zone]').first()).toBeAttached({ timeout: 20_000 })
  expect(Date.now() - closedAt).toBeGreaterThanOrEqual(3000)
  await expect.poll(() => events).toEqual(expect.arrayContaining(['tour-shown', 'tour-done']))

  // The next page load: the welcome popup, no tour.
  await page.reload()
  await expect(welcome(page)).toBeVisible({ timeout: 15_000 })
  await expect(tour(page)).toHaveCount(0)
})

test('Skip closes it at once, counted as skipped; "Take the tour" in the menu or footer replays it', async ({ page, context }, testInfo) => {
  const mobile = testInfo.project.name === 'mobile'
  const { events } = await fakeApis(context)
  await page.goto('/')
  await expect(tour(page)).toBeVisible({ timeout: 15_000 })
  await press(tour(page).getByRole('button', { name: 'Skip' }), mobile)
  await expect(tour(page)).toHaveCount(0)
  await expect.poll(() => events).toEqual(expect.arrayContaining(['tour-shown', 'tour-skip']))
  if (mobile) {
    await press(page.getByRole('button', { name: 'Open menu' }), mobile)
    await press(page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Take the tour' }), mobile)
  } else {
    await page.getByRole('navigation', { name: 'Footer' }).getByRole('button', { name: 'Take the tour' }).click()
  }
  await expect(tour(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tour(page)).toHaveCount(0)
})

test('the tour’s "Sign up free": a full page load to /signup, no ad tab', async ({ page, context }, testInfo) => {
  const mobile = testInfo.project.name === 'mobile'
  await fakeApis(context)
  const tabs: number[] = []
  context.on('page', () => tabs.push(Date.now()))
  await page.goto('/')
  await expect(tour(page)).toBeVisible({ timeout: 15_000 })
  for (let i = 0; i < 4; i++) await press(tour(page).getByRole('button', { name: 'Next' }), mobile)
  await press(tour(page).getByRole('button', { name: 'Sign up free', exact: true }), mobile)
  await page.waitForURL(/\/signup(\?|$)/)
  expect(tabs).toEqual([])
})

test('signed in: no tour', async ({ page, context }) => {
  const { user } = await fakeApis(context)
  const exp = Math.floor(Date.now() / 1000) + 3600
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
  const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: user.id, email: user.email, exp, role: 'authenticated', aud: 'authenticated' })}.e2e`
  await context.addInitScript((value) => localStorage.setItem('naijatr.auth', value), JSON.stringify({ access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'r', user }))
  await page.goto('/')
  await expect(page.getByRole('button', { name: /^Account: / })).toBeVisible()
  await page.waitForTimeout(4000)
  await expect(tour(page)).toHaveCount(0)
  await expect(welcome(page)).toHaveCount(0)
})

test('Explore tiles under the banner (LIVE on football), the phone’s bottom bar, NEW badges', async ({ page, context }, testInfo) => {
  const mobile = testInfo.project.name === 'mobile'
  const { events } = await fakeApis(context)
  await context.addInitScript(() => (localStorage.setItem('naijatr.tour.seen', '1'), localStorage.setItem('naijatr.nexloft.seen', '1')))
  await page.goto('/')
  // A returning visitor: the welcome popup this time (not the tour).
  await welcome(page).waitFor({ state: 'visible', timeout: 15_000 })
  await expect(tour(page)).toHaveCount(0)
  await press(welcome(page).getByRole('button', { name: 'Not now' }), mobile)
  await expect(welcome(page)).toHaveCount(0)
  const explore = page.getByRole('region', { name: 'Explore' })
  await expect(explore).toBeVisible()
  await expect(explore.getByRole('button')).toHaveCount(7)
  const football = explore.getByRole('button', { name: /Live Football/ })
  await expect(football).toContainText('2 matches today')
  await expect(football).toContainText('LIVE')
  await expect(explore.getByRole('button', { name: /Short Dramas/ }).locator('.new-badge')).toBeVisible()
  // Right under the banner: above every title row.
  const exploreTop = (await explore.boundingBox())!.y
  const firstRow = await page.locator('.app-rows section').filter({ hasNot: page.locator('.explore') }).nth(1).boundingBox()
  if (firstRow) expect(exploreTop).toBeLessThan(firstRow.y)
  // No sideways scroll of the page itself.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  const bar = page.getByRole('navigation', { name: 'Sections' })
  if (mobile) {
    await expect(bar).toBeVisible()
    await expect(bar.getByRole('button')).toHaveCount(5)
  } else {
    await expect(bar).toBeHidden()
  }
  await explore.scrollIntoViewIfNeeded()
  if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/explore-${testInfo.project.name}.png` })

  // K-Drama: Series, filtered to Korean.
  await press(explore.getByRole('button', { name: /K-Drama/ }), mobile)
  await page.waitForURL(/industry=korean.*#\/series$/)
  await expect.poll(() => events).toContain('explore-kdrama')
})

test('TV mode: the tour shows, the remote moves through it, and it closes', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'TV is a large screen')
  await page.setViewportSize({ width: 1920, height: 1080 })
  await fakeApis(context)
  await page.goto('/?tv=1')
  await expect(tour(page)).toBeVisible({ timeout: 15_000 })
  await expect(tour(page).getByRole('button', { name: 'Next' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(tour(page).getByRole('button', { name: 'Card 2: Movies & Series' })).toHaveAttribute('aria-current', 'step')
  await expect(page.getByRole('navigation', { name: 'Sections' })).toHaveCount(0)
  if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/tour-tv.png` })
  await page.keyboard.press('Escape')
  await expect(tour(page)).toHaveCount(0)
  await page.evaluate(() => localStorage.removeItem('naijatr:tv'))
})
