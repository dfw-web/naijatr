import './tv/polyfills'
// First, before any ad script can exist: auth taps never reach one (src/ads/authGuard.ts).
import { installAuthGuard } from './ads/authGuard'
installAuthGuard()
// Old invite links (/r/CODE, from the referral program, now off): straight to the home page.
if (/^\/r\/[A-Za-z0-9]{4,12}\/?$/.test(window.location.pathname)) window.history.replaceState(null, '', '/')
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './tv/tv.css'
import App from './App.tsx'
import { isDevHost } from './ads/directLink'
import { startLiveHeartbeat } from './live/heartbeat'
import { listenForInstallPrompt, registerServiceWorker } from './pwa'
import { isFootballPath } from './football/format'
import { FootballRoot } from './football/FootballRoot'
import { isDramasPath } from './dramas/format'
import { DramasRoot } from './dramas/DramasRoot'
import { installRemote } from './tv/remote'
import { isTvMode } from './tv/tvMode'
import { initAccount } from './account/account'
import { installQuietZones } from './ads/adManager'
import { isAuthPath } from './account/pages'
import { AuthRoot } from './account/AuthRoot'
import { startWelcomePopup } from './promo/welcomeStore'
import { hideSplashWhenReady } from './ui/splash'
import { startSeasonal } from './seasonal/seasonal'

listenForInstallPrompt()
registerServiceWorker()
// Optional accounts: signed in on this device before, or back from an email link? Then sync starts.
initAccount()
// Signed-out visitors: the welcome popup (create a free account), ~1.5 s in (src/promo/welcomeStore.ts).
startWelcomePopup()
// The Christmas theme (src/seasonal/): its chunk loads only while it's on (by date, or the owner's preview).
startSeasonal()
// Smart TVs (detected in index.html): arrow-key navigation and the Back key.
if (isTvMode()) installRemote()

const root = document.getElementById('root')!
const app = createRoot(root)
// After the React root, so React still sees every tap: taps on the football player never reach the Multitag.
installQuietZones(root)
// The splash (index.html) plays its exit once the first screen is drawn and loaded (1.1 s – 4 s).
hideSplashWhenReady(root)
app.render(
  <StrictMode>
    {/* The auth pages (/login, /signup, /auth/*) and the Football section (/football) are separate roots from the movie app. */}
    {isAuthPath(window.location.pathname) ? (
      <AuthRoot />
    ) : isFootballPath(window.location.pathname) ? (
      <FootballRoot />
    ) : isDramasPath(window.location.pathname) ? (
      <DramasRoot />
    ) : (
      <App />
    )}
  </StrictMode>,
)

// Live viewer counter (/admin/live): a heartbeat once a minute while the tab is visible.
if (!isDevHost()) startLiveHeartbeat()
