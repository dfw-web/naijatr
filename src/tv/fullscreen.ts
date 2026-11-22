/** Fullscreen with the webkit-prefixed fallback older TV browsers (Chromium < 71) need. */

type WebkitElement = HTMLElement & { webkitRequestFullscreen?: () => void }
type WebkitDocument = Document & {
  webkitFullscreenElement?: Element | null
  webkitExitFullscreen?: () => void
  webkitFullscreenEnabled?: boolean
}

export const fullscreenElement = (): Element | null =>
  document.fullscreenElement ?? (document as WebkitDocument).webkitFullscreenElement ?? null

/** False where only videos can go fullscreen (iPhone Safari). */
export const fullscreenSupported = (): boolean =>
  Boolean(document.fullscreenEnabled ?? (document as WebkitDocument).webkitFullscreenEnabled)

/** Calls `onChange` whenever something enters or leaves fullscreen. Returns the unsubscribe. */
export function onFullscreenChange(onChange: () => void): () => void {
  document.addEventListener('fullscreenchange', onChange)
  document.addEventListener('webkitfullscreenchange', onChange)
  return () => {
    document.removeEventListener('fullscreenchange', onChange)
    document.removeEventListener('webkitfullscreenchange', onChange)
  }
}

/** Must run inside a key press or click. Failure (not allowed, unsupported) is ignored. */
/** Resolves once in fullscreen (or right away on the old webkit call); never rejects. */
export function enterFullscreen(el: HTMLElement | null): Promise<void> {
  if (!el || fullscreenElement()) return Promise.resolve()
  try {
    if (el.requestFullscreen) return el.requestFullscreen().catch(() => undefined)
    ;(el as WebkitElement).webkitRequestFullscreen?.()
  } catch {
    // Stays in the page; everything still works.
  }
  return Promise.resolve()
}

type LockableOrientation = ScreenOrientation & { lock?: (o: string) => Promise<void>; unlock?: () => void }
const orientation = (): LockableOrientation | undefined =>
  typeof screen === 'undefined' ? undefined : (screen.orientation as LockableOrientation | undefined)

/**
 * Phones (Android Chrome): turn to landscape while in fullscreen. Only works in
 * fullscreen, and not at all on desktops and iPhone: failure is ignored.
 */
export function lockLandscape() {
  try {
    void orientation()?.lock?.('landscape')?.catch(() => undefined)
  } catch {
    // Not supported here.
  }
}

export function unlockOrientation() {
  try {
    orientation()?.unlock?.()
  } catch {
    // Nothing locked.
  }
}

export function exitFullscreen() {
  try {
    if (document.exitFullscreen) void document.exitFullscreen().catch(() => undefined)
    else (document as WebkitDocument).webkitExitFullscreen?.()
  } catch {
    // Nothing to exit.
  }
}
