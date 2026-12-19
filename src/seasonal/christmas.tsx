/** @jsxRuntime classic */
/** @jsx h */
/** @jsxFrag Fragment */
import type { JSX as ReactJSX, ReactNode } from 'react'
import type { SimulatedDay } from '../config/seasonal'
import type { ChristmasDeps } from './seasonal'
import './christmas.css'

/**
 * The Christmas theme, loaded only while it's on (./seasonal.ts). Most of it
 * is CSS under html.xmas (./christmas.css: colours, fairy lights, the Santa
 * hat, card glow, section icons, the hero's ribbon, the footer's hills). This
 * adds what CSS can't: the snow (one canvas), the banner under the header,
 * the snow switch in the header, the owner's "Preview mode" badge and the
 * home page's Christmas row.
 */

/*
 * What this chunk needs from the main bundle (the ad manager, the TV check,
 * the seasonal store, the banner texts) comes in through mountChristmas, not
 * imports: importing them would make the bundler split them out of the main
 * bundle into a shared chunk, and the normal theme would pay for it.
 */
let deps: ChristmasDeps
/** Tests render the parts on their own. */
export const provideDeps = (given: ChristmasDeps) => void (deps = given)
const useSeasonal = () => deps.useSeasonal()
// React too, for the same reason: the JSX below compiles to h(…) (the pragmas at the top), and the hooks are React's own.
type React = ChristmasDeps['react']
// oxlint-disable-next-line no-unused-vars -- used by the compiled JSX
function h(type: Parameters<React['createElement']>[0], props: Record<string, unknown> | null, ...children: ReactNode[]) {
  return deps.react.createElement(type, props, ...children)
}
// The JSX types for h: React's own.
// eslint-disable-next-line @typescript-eslint/no-namespace
declare namespace h {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    type Element = ReactJSX.Element
    type ElementType = ReactJSX.ElementType
    type ElementClass = ReactJSX.ElementClass
    type ElementAttributesProperty = ReactJSX.ElementAttributesProperty
    type ElementChildrenAttribute = ReactJSX.ElementChildrenAttribute
    type LibraryManagedAttributes<C, P> = ReactJSX.LibraryManagedAttributes<C, P>
    type IntrinsicAttributes = ReactJSX.IntrinsicAttributes
    type IntrinsicClassAttributes<T> = ReactJSX.IntrinsicClassAttributes<T>
    type IntrinsicElements = ReactJSX.IntrinsicElements
  }
}
// oxlint-disable-next-line no-unused-vars -- used by the compiled JSX (<>…</>)
const Fragment = ({ children }: { children?: ReactNode }) => deps.react.createElement(deps.react.Fragment, null, children)
const useState = ((initial: unknown) => deps.react.useState(initial)) as React['useState']
const useEffect: React['useEffect'] = (effect, dependencies) => deps.react.useEffect(effect, dependencies)
const useRef = ((initial: unknown) => deps.react.useRef(initial)) as React['useRef']
const useSyncExternalStore: React['useSyncExternalStore'] = (subscribe, get, server) => deps.react.useSyncExternalStore(subscribe, get, server)

// ---- Snow ----

const SNOW_OFF_KEY = 'naijatr.xmas.snowOff'
const snowListeners = new Set<() => void>()
let snowOff = (() => {
  try {
    return localStorage.getItem(SNOW_OFF_KEY) === '1'
  } catch {
    return false
  }
})()

export function setSnowOff(off: boolean) {
  snowOff = off
  try {
    if (off) localStorage.setItem(SNOW_OFF_KEY, '1')
    else localStorage.removeItem(SNOW_OFF_KEY)
  } catch {
    // Remembered for this page only.
  }
  snowListeners.forEach((listener) => listener())
}

const useSnowOff = () =>
  useSyncExternalStore(
    (listener) => {
      snowListeners.add(listener)
      return () => void snowListeners.delete(listener)
    },
    () => snowOff,
    () => snowOff,
  )

const matches = (query: string) => typeof matchMedia === 'function' && matchMedia(query).matches

/**
 * How many flakes this device gets: 40 on a computer, 20 on a phone; half on
 * a modest device (4 cores or fewer, 2 GB or less), none on a weak one, on a
 * TV, with reduced motion, or on the football pages (live streams).
 */
export function flakeBudget(env: { tv?: boolean; reducedMotion?: boolean; mobile?: boolean; cores?: number; memory?: number; path?: string } = {}): number {
  const tv = env.tv ?? deps.isTvMode()
  const reducedMotion = env.reducedMotion ?? matches('(prefers-reduced-motion: reduce)')
  const path = env.path ?? window.location.pathname
  if (tv || reducedMotion || /^\/football(\/|$)/.test(path)) return 0
  const mobile = env.mobile ?? matches('(max-width: 768px), (pointer: coarse)')
  const cores = env.cores ?? (navigator.hardwareConcurrency || 8)
  const memory = env.memory ?? ((navigator as { deviceMemory?: number }).deviceMemory || 8)
  if (cores <= 2 || memory <= 1) return 0
  const count = mobile ? 20 : 40
  return cores <= 4 || memory <= 2 ? count / 2 : count
}

/** A player (film, episode, trailer, football or drama) is on the page: no snow, no banner, no glow over it. */
export const playbackOpen = () => deps.isPlaybackOpen() || document.querySelector('video') !== null

/** Checks once a second, like the greeting does (the player lives in the page, not in a store). */
function usePlaybackOpen() {
  const [open, setOpen] = useState(playbackOpen)
  useEffect(() => {
    const timer = window.setInterval(() => setOpen(playbackOpen()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    document.documentElement.classList.toggle('xmas--playing', open)
    return () => document.documentElement.classList.remove('xmas--playing')
  }, [open])
  return open
}

interface Flake {
  x: number
  y: number
  r: number
  speed: number
  sway: number
  phase: number
}

const newFlake = (width: number, height: number, anywhere: boolean): Flake => ({
  x: Math.random() * width,
  y: anywhere ? Math.random() * height : -6,
  r: 1 + Math.random() * 2.2,
  speed: 22 + Math.random() * 38,
  sway: 8 + Math.random() * 18,
  phase: Math.random() * Math.PI * 2,
})

function Snow({ count, paused }: { count: number; paused: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden')

  useEffect(() => {
    const onVisibility = () => setHidden(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  const running = !paused && !hidden && count > 0
  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context || !running) return
    // Sharp enough, without drawing 9× the pixels on a 3× phone.
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5)
    let width = 0
    let height = 0
    const resize = () => {
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.fillStyle = 'rgba(255, 255, 255, 0.85)'
    }
    resize()
    window.addEventListener('resize', resize, { passive: true })
    const flakes = Array.from({ length: count }, () => newFlake(width, height, true))
    let frame = 0
    let last = performance.now()
    const draw = (now: number) => {
      // Seconds since the last frame (capped: a long pause doesn't teleport the flakes).
      const step = Math.min((now - last) / 1000, 0.05)
      last = now
      context.clearRect(0, 0, width, height)
      context.beginPath()
      for (let i = 0; i < flakes.length; i++) {
        const flake = flakes[i]
        flake.y += flake.speed * step
        flake.phase += step
        if (flake.y > height + 6) flakes[i] = newFlake(width, height, false)
        const x = flake.x + Math.sin(flake.phase) * flake.sway
        context.moveTo(x + flake.r, flake.y)
        context.arc(x, flake.y, flake.r, 0, Math.PI * 2)
      }
      context.fill()
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
      context.clearRect(0, 0, width, height)
    }
  }, [running, count])

  return <canvas ref={canvasRef} className="xmas-snow" aria-hidden="true" style={{ opacity: running ? 1 : 0 }} />
}

/** The ❄️ switch, beside the header's logo (the movie, football and drama headers, and the sign-in pages' bar). */
function SnowToggle() {
  const off = useSnowOff()
  const [slot, setSlot] = useState<HTMLElement | null>(null)

  useEffect(() => {
    let current: HTMLElement | null = null
    const place = () => {
      const logo = document.querySelector('.navbar__logo, .account-auth-root__home')
      if (!logo) return
      if (current && current.isConnected && current.previousElementSibling === logo) return
      current?.remove()
      current = document.createElement('span')
      current.className = 'xmas-toggle-slot'
      // Taps on it never open an ad (src/ads/adManager.ts).
      current.setAttribute(deps.quietAdsAttr, '')
      logo.after(current)
      setSlot(current)
    }
    place()
    // The header may come later (a lazy section) or be drawn again.
    const timer = window.setInterval(place, 1000)
    return () => {
      window.clearInterval(timer)
      current?.remove()
    }
  }, [])

  if (!slot) return null
  return deps.createPortal(
    <button
      type="button"
      className={`xmas-toggle${off ? ' xmas-toggle--off' : ''}`}
      aria-pressed={!off}
      aria-label={off ? 'Turn snow on' : 'Turn snow off'}
      title={off ? 'Turn snow on' : 'Turn snow off'}
      onClick={() => setSnowOff(!off)}
    >
      <span aria-hidden="true">❄️</span>
    </button>,
    slot,
  )
}

// ---- The banner ----

/**
 * Each message has its own dismiss key: closing one never hides the next. The
 * owner's simulated days are kept apart, so trying the simulator never hides
 * the real message on that device.
 */
export const bannerDismissKey = (id: string, simulate: SimulatedDay | null) => `naijatr.xmas.banner.${id}${simulate ? '.sim' : ''}`
const isDismissed = (key: string) => {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

/** The countdown's tap: to the home page's Christmas row (loaded on the way, if it hasn't been yet). */
export function goToChristmasRow() {
  const target = document.getElementById('christmas') ?? document.querySelector<HTMLElement>('[data-xmas-row]')
  if (!target) {
    // Another page (dramas, football, a film's page…): the home page, at the row.
    window.location.assign('/#christmas')
    return
  }
  target.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/** The message itself, until its ✕ is pressed; never while a player is open. Its ✕ never opens an ad. */
export function SeasonalBanner() {
  const { day, simulate } = useSeasonal()
  const banner = deps.bannerFor(day)
  const key = banner ? bannerDismissKey(banner.id, simulate) : ''
  const [closed, setClosed] = useState<string | null>(null)
  const playing = usePlaybackOpen()
  const visible = Boolean(banner) && key !== closed && !isDismissed(key) && !playing

  if (!visible || !banner) return null
  const close = () => {
    try {
      localStorage.setItem(key, '1')
    } catch {
      // Closed for this page only.
    }
    setClosed(key)
  }
  const message = (
    <>
      <span aria-hidden="true">{banner.icon}</span> {banner.text}
    </>
  )
  return (
    <div className="xmas-banner" role="status" {...{ [deps.quietAdsAttr]: '' }}>
      <span className="xmas-banner__flake" aria-hidden="true">
        ❄
      </span>
      {banner.action === 'christmas-row' ? (
        <button type="button" className="xmas-banner__text xmas-banner__link" onClick={goToChristmasRow}>
          {message}
        </button>
      ) : (
        <p className="xmas-banner__text">{message}</p>
      )}
      <button type="button" className="xmas-banner__close" aria-label="Close" onClick={close}>
        ✕
      </button>
    </div>
  )
}

/**
 * Where the banner goes: a block in the page itself, straight after the
 * header, so it pushes the page down instead of covering it. The header is
 * fixed, so the slot starts below it; its negative bottom margin gives back
 * the header's height that the page under it already leaves at its top.
 * Pages without the site header (sign-in) get no banner.
 */
function BannerSlot() {
  const [slot, setSlot] = useState<HTMLElement | null>(null)

  useEffect(() => {
    let current: HTMLElement | null = null
    const place = () => {
      const header = document.querySelector('header.navbar')
      if (!header) {
        if (current) {
          current.remove()
          current = null
          setSlot(null)
        }
        return
      }
      if (current && current.isConnected && current.previousElementSibling === header) return
      current?.remove()
      current = document.createElement('div')
      current.className = 'xmas-banner-slot'
      current.setAttribute(deps.quietAdsAttr, '')
      header.after(current)
      setSlot(current)
    }
    place()
    // The header may come later (a lazy section) or be drawn again.
    const timer = window.setInterval(place, 1000)
    return () => {
      window.clearInterval(timer)
      current?.remove()
    }
  }, [])

  if (!slot) return null
  return deps.createPortal(<SeasonalBanner />, slot)
}

const SIMULATED_LABELS: Record<SimulatedDay, string> = { dec1: 'Dec 1', dec10: 'Dec 10', dec24: 'Dec 24', dec25: 'Dec 25', dec28: 'Dec 28', dec31: 'Dec 31', jan1: 'Jan 1', normal: 'Normal day' }

/** The owner's corner badge, until the season starts for everyone. */
export function PreviewBadge() {
  const { preview, simulate } = useSeasonal()
  if (!preview) return null
  return (
    <p className="xmas-preview" role="note">
      🎄 Preview mode{simulate ? ` · ${SIMULATED_LABELS[simulate]}` : ''}
    </p>
  )
}

/** True once the page has loaded and the browser has had an idle moment (+2 s): the snow never competes with the first load. */
function useSettled() {
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    let timer = 0
    let idle = 0
    const idleWindow = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void }
    const afterLoad = () => {
      timer = window.setTimeout(() => {
        if (idleWindow.requestIdleCallback) idle = idleWindow.requestIdleCallback(() => setSettled(true), { timeout: 3000 })
        else setSettled(true)
      }, 2000)
    }
    if (document.readyState === 'complete') afterLoad()
    else window.addEventListener('load', afterLoad, { once: true })
    return () => {
      window.removeEventListener('load', afterLoad)
      window.clearTimeout(timer)
      if (idle) idleWindow.cancelIdleCallback?.(idle)
    }
  }, [])
  return settled
}

function ChristmasLayer() {
  const off = useSnowOff()
  const playing = usePlaybackOpen()
  const settled = useSettled()
  const [count] = useState(() => flakeBudget())
  return (
    <>
      {count > 0 && settled && <Snow count={count} paused={off || playing} />}
      {count > 0 && <SnowToggle />}
      <BannerSlot />
      <PreviewBadge />
    </>
  )
}

/** Shows the layer (./seasonal.ts calls it once the theme is on); returns how to take it down. */
export function mountChristmas(given: ChristmasDeps): () => void {
  provideDeps(given)
  const container = document.createElement('div')
  container.id = 'nt-xmas'
  container.setAttribute(deps.quietAdsAttr, '')
  document.body.appendChild(container)
  // Taps on the layer never reach the ad scripts (src/ads/adManager.ts).
  deps.installQuietZones(container)
  const root = deps.createRoot(container)
  root.render(<ChristmasLayer />)
  return () => {
    root.unmount()
    container.remove()
  }
}
