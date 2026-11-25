import { lazy, Suspense, useState } from 'react'
import { Analytics } from '@vercel/analytics/react'
import { AdsBackNotice } from '../ads/AdsBackNotice'
import { AdUpsell } from '../ads/AdUpsell'
import { rememberNoAdsFlag } from '../ads/directLink'
import { useMultitag } from '../ads/monetag'
import { analyticsBeforeSend } from '../analytics'
import { TvAdBreakHost } from '../tv/TvAdBreak'
import { TelegramGateHost } from '../gate/TelegramGate'
import { InstallAppHost } from '../components/InstallApp'
import { UpdateBar } from '../components/UpdateBar'
import { FeedbackHost } from '../feedback/Feedback'
import { WelcomePopupHost } from '../promo/WelcomePopup'
import { ReferralNoticeHost, ReferralPopupHost } from '../referral/Program'
import { NexloftSpotlightHost } from '../promo/Nexloft'
import { trackLoading } from '../ui/loadingTracker'

// Loaded on demand, so the movie pages never download the Football section.
const FootballApp = lazy(() => trackLoading(import('./FootballApp')))

export function FootballRoot() {
  // Before FootballApp rewrites the URL to its route.
  useState(() => rememberNoAdsFlag())
  // The Monetag Multitag, once (after the ?noads= check above).
  useMultitag()
  return (
    <>
      <Suspense fallback={null}>
        <FootballApp />
      </Suspense>
      {/* Vercel Web Analytics for the Football section (a separate root from App). */}
      <TvAdBreakHost />
      <TelegramGateHost />
      <AdsBackNotice />
      <AdUpsell />
      <InstallAppHost />
      <UpdateBar />
      <FeedbackHost />
      <WelcomePopupHost />
      <ReferralPopupHost />
      <ReferralNoticeHost />
      {/* "Built by Nexloft Digital": once per device, after any popup (src/promo/nexloftStore.ts). */}
      <NexloftSpotlightHost />
      <Analytics beforeSend={analyticsBeforeSend} />
    </>
  )
}
