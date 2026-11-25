import { useEffect, useState } from 'react'
import { authButton } from '../ads/authGuard'
import { Check, Copy, Sparkles, X } from 'lucide-react'
import { openSignIn, useAccount } from '../account/account'
import { AccountIdentity } from '../account/PremiumAvatar'
import { goToPage } from '../account/pages'
import { holdAdsThisTap, useAdOverlay } from '../ads/adManager'
import { isTvMode } from '../tv/tvMode'
import { useHoldNotices } from '../ui/noticeQueue'
import { promoEndText } from '../promo/promoText'
import { AD_FREE_PLANS, buyLink, FROM_PRICE, naira } from '../config/adFree'
import {
  dismissRenewToday,
  lagosDate,
  RENEW_REMINDER_MS,
  renewDismissedToday,
  requestBuyOption,
} from './copy'
import {
  dismissActivation,
  dismissUnlock,
  refreshReferralStatus,
  useActivationDue,
  useAdFree,
  useReferralStatus,
  useUnlockDue,
} from './status'
import './referral.css'

/**
 * The ad-free screens: /ad-free ("Go ad-free": buying it), the header's
 * "Go ad-free" button, the unlock and paid-activation notices, the renew
 * reminder and the account page's ad-free card. Inviting friends is gone from
 * the site (2026-11-22): nothing offers it any more. Links already shared
 * still count on the server, and an unlock still shows its notice.
 * Promotions never say how long ad-free lasts; only the account page shows
 * the user's own end date. Everything promotional hides for ad-free accounts.
 */

/** The referral screens show only where accounts exist (Supabase set up) and off TVs. */
const useReferralsOn = () => useAccount().status !== 'disabled' && !isTvMode()

const openInvite = () => {
  holdAdsThisTap()
  goToPage('ad-free')
}

export function BuyAdFree() {
  const { status: account, user } = useAccount()
  const [plan, setPlan] = useState(AD_FREE_PLANS[0])
  const [copied, setCopied] = useState(false)
  const email = account === 'signedIn' ? (user?.email ?? null) : null
  const copyEmail = async () => {
    if (!email) return
    holdAdsThisTap()
    try {
      await navigator.clipboard.writeText(email)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('Copy your account email:', email)
    }
  }
  return (
    <div className="account-card buy-ad-free">
      <h2 className="account-card__title">🚫 Tired of ads? Get NAIJA TR AD-FREE! 🍿⚽</h2>
      <p className="account-card__muted">
        Watch movies, series, anime, K-drama &amp; live football with no ads, no pop-ups, no interruptions 😎
      </p>
      <p className="buy-ad-free__pricing">💰 Pricing:</p>
      <div className="buy-ad-free__plans" role="radiogroup" aria-label="Plan">
        {AD_FREE_PLANS.map((option) => (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={option.id === plan.id}
            className={option.id === plan.id ? 'buy-ad-free__plan buy-ad-free__plan--on' : 'buy-ad-free__plan'}
            onClick={() => setPlan(option)}
          >
            ✅ {option.label}: {naira(option.price)}
            {option.extra ? ` ${option.extra}` : ''}
          </button>
        ))}
      </div>
      {account === 'signedIn' && email ? (
        <>
          <p className="buy-ad-free__email">
            Your account email: <strong>{email}</strong>. Send this to us on Telegram so we can activate it.{' '}
            <button type="button" className="account-page__ghost buy-ad-free__copy" onClick={() => void copyEmail()}>
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} {copied ? 'Copied!' : 'Copy email'}
            </button>
          </p>
          <a className="account-page__primary buy-ad-free__chat" href={buyLink(plan, email)} target="_blank" rel="noopener noreferrer" onClick={() => holdAdsThisTap()}>
            Chat on Telegram to buy
          </a>
        </>
      ) : account === 'checking' ? (
        <p className="account-card__muted" role="status">
          Signing you in…
        </p>
      ) : (
        <>
          <p className="buy-ad-free__email">Create a free account first, so we can activate ad-free on it.</p>
          <div className="account-card__actions">
            <button type="button" className="account-page__primary" {...authButton('signup')} onClick={() => openSignIn('create')}>
              Sign up
            </button>
            <button type="button" className="account-page__ghost" {...authButton('login')} onClick={() => openSignIn('login')}>
              Log in
            </button>
          </div>
        </>
      )}
    </div>
  )
}

/** /ad-free: buying ad-free (the referral program has its own page, /invite: Program.tsx). */
export function AdFreePage() {
  const { status: account, user } = useAccount()
  const status = useReferralStatus()
  // Ad-free through the Free Ad-Free Week or the welcome trial only: buying is still offered.
  const adFree = useAdFree() && !status?.promoAdFree && !status?.trialOnly
  useEffect(() => {
    if (account === 'signedIn') void refreshReferralStatus()
  }, [account])

  return (
    <section className="account-page invite-page" aria-labelledby="invite-title" data-quiet-ads="">
      <h1 id="invite-title" className="account-page__title">
        🎁 Go ad-free
      </h1>
      {account === 'signedIn' && user && <AccountIdentity email={user.email} />}
      {adFree ? (
        <p className="invite-page__badge">
          <Sparkles aria-hidden="true" /> You're enjoying NAIJA TR ad-free.
        </p>
      ) : (
        <BuyAdFree />
      )}
    </section>
  )
}

/** The header's "🎁 Go ad-free" (hidden for ad-free accounts). */
export function GoAdFreeButton() {
  const on = useReferralsOn()
  const adFree = useAdFree()
  if (!on || adFree) return null
  return (
    <button type="button" className="go-ad-free" onClick={openInvite}>
      <span aria-hidden="true">🎁</span> Go ad-free
    </button>
  )
}

/** "🎉 You've unlocked NAIJA TR ad-free!" once, after an unlock. */
export function UnlockNoticeHost() {
  const due = useUnlockDue()
  useAdOverlay(due)
  if (!due) return null
  return (
    <div className="promo" role="dialog" aria-modal="true" aria-labelledby="unlock-title">
      <div className="promo__panel">
        <p id="unlock-title" className="promo__title">
          🎉 You've unlocked NAIJA TR ad-free!
        </p>
        <p className="promo__text">Your friends joined, so ads are off on every device you're signed in on. Thank you! ❤️</p>
        <div className="promo__actions">
          <button
            type="button"
            className="promo__primary"
            onClick={() => {
              holdAdsThisTap()
              dismissUnlock()
            }}
          >
            Enjoy 🍿
          </button>
        </div>
      </div>
    </div>
  )
}

/** Opens /invite on "Buy ad-free". */
const openBuy = () => {
  requestBuyOption()
  openInvite()
}

/**
 * The account page's ad-free card: the only place the end date shows, with
 * "Renew" (the Telegram chat); or, not ad-free, "Go ad-free" with both options.
 */
export function AdFreeCard() {
  const status = useReferralStatus()
  const { user } = useAccount()
  useEffect(() => {
    void refreshReferralStatus()
  }, [])
  if (!status?.signedIn) return null
  if (status.promoAdFree && status.promo) {
    return (
      <div className="account-card">
        <h2 className="account-card__title">Ad-free</h2>
        <p className="account-card__value">
          <Sparkles aria-hidden="true" /> Free ad-free week: ends {promoEndText(status.promo.end)}
        </p>
        <p className="account-card__muted">Keep it after that:</p>
        <div className="account-card__actions">
          <button type="button" className="account-page__primary" onClick={openBuy}>
            💳 Buy ad-free from {naira(FROM_PRICE)}
          </button>
        </div>
      </div>
    )
  }
  // The welcome trial: Premium, with no date or timer shown, and how to keep it.
  if (status.adFree && status.trialOnly) {
    return (
      <div className="account-card">
        <h2 className="account-card__title">Ad-free</h2>
        <p className="account-card__value">
          <Sparkles aria-hidden="true" /> 👑 Premium (ad-free): your welcome gift
        </p>
        <p className="account-card__muted">Keep it after that:</p>
        <div className="account-card__actions">
          <button type="button" className="account-page__primary" onClick={openBuy}>
            💳 Buy ad-free from {naira(FROM_PRICE)}
          </button>
        </div>
      </div>
    )
  }
  if (status.adFree) {
    const timed = !status.permanent && status.adFreeUntil
    return (
      <div className="account-card">
        <h2 className="account-card__title">Ad-free</h2>
        <p className="account-card__value">
          <Sparkles aria-hidden="true" /> {timed ? `Ad-free until ${lagosDate(status.adFreeUntil!)}` : 'Ad-free on all your devices'}
        </p>
        <div className="account-card__actions">
          {timed && (
            <a className="account-page__primary" href={buyLink(AD_FREE_PLANS[0], user?.email)} target="_blank" rel="noopener noreferrer" onClick={() => holdAdsThisTap()}>
              Renew
            </a>
          )}
        </div>
      </div>
    )
  }
  return (
    <div className="account-card">
      <h2 className="account-card__title">🎁 Go ad-free</h2>
      <div className="account-card__actions">
        <button type="button" className="account-page__primary" onClick={openBuy}>
          💳 Buy ad-free from {naira(FROM_PRICE)}
        </button>
      </div>
    </div>
  )
}

/** "🎉 NAIJA TR ad-free is active until…", once after a paid grant. */
export function ActivationNoticeHost() {
  const due = useActivationDue()
  const status = useReferralStatus()
  useAdOverlay(due)
  if (!due || !status?.adFreeUntil) return null
  return (
    <div className="promo" role="dialog" aria-modal="true" aria-labelledby="activation-title">
      <div className="promo__panel">
        <p id="activation-title" className="promo__title">
          🎉 NAIJA TR ad-free is active until {lagosDate(status.adFreeUntil)}.
        </p>
        <p className="promo__text">Thank you! ❤️</p>
        <div className="promo__actions">
          <button
            type="button"
            className="promo__primary"
            onClick={() => {
              holdAdsThisTap()
              dismissActivation()
            }}
          >
            Enjoy 🍿
          </button>
        </div>
      </div>
    </div>
  )
}

/** In the last 3 days of a timed ad-free: "Your ad-free ends on… Renew", at most once a day. */
export function RenewReminderHost() {
  const status = useReferralStatus()
  const { user } = useAccount()
  const activation = useActivationDue()
  const unlock = useUnlockDue()
  const [closed, setClosed] = useState(() => renewDismissedToday())
  const [now] = useState(() => Date.now())
  // Their own timed ad-free (the Free Ad-Free Week's end isn't something to renew).
  // (Not the welcome trial: no date or timer is shown for it.)
  const until = status?.signedIn && status.adFree && !status.promoAdFree && !status.trialOnly && !status.permanent && status.adFreeUntil ? Date.parse(status.adFreeUntil) : NaN
  const due = !closed && !activation && !unlock && until > now && until - now <= RENEW_REMINDER_MS
  useHoldNotices(due)
  if (!due) return null
  const close = () => {
    dismissRenewToday()
    setClosed(true)
  }
  return (
    <div className="ads-back renew-reminder" role="status">
      <p className="ads-back__text">Your ad-free ends on {lagosDate(status!.adFreeUntil!)}. Renew to keep watching without ads.</p>
      <a
        className="ads-back__ok"
        href={buyLink(AD_FREE_PLANS[0], user?.email)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => {
          holdAdsThisTap()
          close()
        }}
      >
        Renew
      </a>
      <button type="button" className="renew-reminder__close" aria-label="Close" onClick={close}>
        <X aria-hidden="true" />
      </button>
    </div>
  )
}
